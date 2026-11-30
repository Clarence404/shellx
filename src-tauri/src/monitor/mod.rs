pub mod manager;

use crate::protocol::ssh::exec_cmd;
use crate::protocol::RusshHandle;
use serde::Serialize;
use std::collections::HashMap;
use tauri::{AppHandle, Emitter};
use tokio::time::{sleep, Duration};

pub const EV_SNAPSHOT: &str = "monitor:snapshot";
pub const EV_UNSUPPORTED: &str = "monitor:unsupported";

pub const DEFAULT_POLL_INTERVAL: Duration = Duration::from_secs(2);

/// Dynamic data — polled on every tick.
const POLL_CMD: &str = concat!(
    "echo '---STAT---'; cat /proc/stat; ",
    "echo '---MEM---'; cat /proc/meminfo; ",
    "echo '---NET---'; cat /proc/net/dev; ",
    // Every fixed field here is space-free, so the parser can split off
    // exactly six and keep the rest as the command line. `comm` is not
    // among them for that reason — a process name may contain spaces.
    "echo '---PS---'; ps -eo pid=,stat=,pcpu=,pmem=,rss=,etimes=,args= --sort=-%cpu 2>/dev/null | head -60; ",
    "echo '---DF---'; df -Pl 2>/dev/null; ",
    // Inodes run out independently of bytes: a /var full of tiny files
    // reports free space right up to the write that fails.
    "echo '---DFI---'; df -Pil 2>/dev/null; ",
    // Pressure stall information (kernel 4.20+): the share of time tasks
    // were blocked waiting for each resource. Says directly what CPU% and
    // free memory can only hint at. Absent on older kernels.
    "echo '---PSI---'; for r in cpu memory io; do echo \"@$r\"; cat /proc/pressure/$r 2>/dev/null; done; ",
    "echo '---VMSTAT---'; grep -E '^(pswpin|pswpout|pgmajfault) ' /proc/vmstat; ",
    // Counting states server-side keeps a box with 50k sockets from
    // shipping 50k lines every two seconds.
    "echo '---SOCK---'; ss -tan 2>/dev/null | awk 'NR>1{print $1}' | sort | uniq -c; ",
    "echo '---SNMP---'; grep -A1 '^Tcp:' /proc/net/snmp 2>/dev/null; ",
    "echo '---DISKIO---'; cat /proc/diskstats; ",
    "echo '---UPTIME---'; cat /proc/uptime; ",
    "echo '---LOADAVG---'; cat /proc/loadavg; ",
    // systemctl --failed is fast (loop only over the few failed units), so
    // it stays in the main poll. Docker is NOT here — `docker stats` needs
    // ~1.5s to sample, which would slow every snapshot; it runs on its own
    // slower loop (see DOCKER_CMD) and the main poll reads the cache.
    "echo '---FAILED---'; command -v systemctl >/dev/null 2>&1 && systemctl --failed --no-legend --plain 2>/dev/null | awk '{print $1}' | while read u; do printf '%s\\t' \"$u\"; systemctl show \"$u\" -p Result,ExecMainStatus,ActiveEnterTimestamp,Description --value 2>/dev/null | paste -sd '\\t' -; done"
);

/// How the monitored user can reach the Docker daemon, from the init probe.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum DockerMode {
    /// No `docker` binary on PATH — the Containers tab stays hidden.
    None,
    /// Daemon reachable directly.
    Plain,
    /// Reachable only through passwordless `sudo -n docker`.
    Sudo,
    /// Docker installed but unreachable (needs NOPASSWD sudo) — the tab shows
    /// with a hint instead of a container list.
    Denied,
}

impl DockerMode {
    fn parse(s: &str) -> Self {
        match s.trim() {
            "plain" => Self::Plain,
            "sudo" => Self::Sudo,
            "denied" => Self::Denied,
            _ => Self::None,
        }
    }
    /// Docker is present in some form → show the Containers tab.
    fn present(self) -> bool { !matches!(self, Self::None) }
    /// We can actually read container stats → run the docker poll loop.
    fn pollable(self) -> bool { matches!(self, Self::Plain | Self::Sudo) }
}

/// Docker snapshot command — its own slower loop so `docker stats`'s sampling
/// latency never delays the main metrics. `sudo` prefixes each call with
/// `sudo -n` for hosts whose user reaches the daemon only through sudo.
fn docker_cmd(sudo: bool) -> String {
    let d = if sudo { "sudo -n docker" } else { "docker" };
    // Kept out of the format string so their `{{…}}` braces aren't parsed;
    // the `\t` here are real tabs, matching what parse_containers splits on.
    let ps_fmt = "{{.Names}}\t{{.Image}}\t{{.State}}\t{{.Status}}";
    let stats_fmt = "{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.NetIO}}\t{{.BlockIO}}";
    format!(
        "echo '---DOCKERPS---'; {d} ps --no-trunc --format '{ps}' 2>/dev/null; \
         echo '---DOCKERSTATS---'; {d} stats --no-stream --format '{stats}' 2>/dev/null",
        d = d, ps = ps_fmt, stats = stats_fmt,
    )
}

/// Static data — fetched once at session start. Doubles as the Linux
/// platform check: if /proc/stat is empty the host is not Linux.
const INIT_CMD: &str = concat!(
    "echo '---STAT---'; cat /proc/stat 2>/dev/null | head -1; ",
    "echo '---OSREL---'; cat /etc/os-release 2>/dev/null; ",
    "echo '---CPUINFO---'; grep -m1 '^model name' /proc/cpuinfo 2>/dev/null; ",
    "echo '---VIRT---'; (systemd-detect-virt 2>/dev/null || echo none); ",
    // Docker reachability, as a mode: `plain` (daemon reachable directly),
    // `sudo` (only via passwordless `sudo -n docker`), `denied` (docker is
    // installed but neither works — needs NOPASSWD sudo), or empty (no docker).
    "echo '---DOCKERMODE---'; if command -v docker >/dev/null 2>&1; then if docker info >/dev/null 2>&1; then echo plain; elif sudo -n docker info >/dev/null 2>&1; then echo sudo; else echo denied; fi; fi; ",
    "echo '---UNAME---'; uname -snrm; hostname"
);

// ── Serializable snapshot types ─────────────────────────────────────────────

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MonitorSnapshot {
    pub connection_id: String,
    pub ts: u64,
    pub cpu: Option<CpuInfo>,
    pub memory: MemInfo,
    pub network: Vec<NetworkInfo>,
    pub processes: Vec<ProcessRow>,
    pub disks: Vec<DiskMount>,
    /// One line for "how big is this machine" — the per-mount rows
    /// answer it only if you add them up in your head, and adding them
    /// up naively is wrong.
    pub disk_totals: DiskTotals,
    pub disk_io: DiskIo,
    /// Per-device I/O for this interval, busiest first. Empty on the
    /// first sample, when there is nothing to diff against.
    pub device_io: Vec<DeviceIo>,
    pub system: SystemInfo,
    /// Docker containers (empty when docker is absent or not reachable).
    pub containers: Vec<ContainerRow>,
    /// True once the docker loop has fetched at least once — lets the UI
    /// show a loading state instead of a premature "no containers".
    pub containers_loaded: bool,
    /// systemd units in the failed state (empty on non-systemd hosts).
    pub failed_units: Vec<FailedUnit>,
    /// 1 / 5 / 15-minute load averages — a real look back over the 15 min
    /// before the panel was opened, at no extra cost.
    /// None on kernels without PSI (pre-4.20).
    pub pressure: Option<Pressure>,
    pub paging: Paging,
    pub tcp: TcpInfo,
    pub load: Option<LoadAvg>,
    /// Cumulative-since-boot figures, derived from the same /proc counters
    /// we already read for the per-second deltas.
    pub since_boot: SinceBoot,
}

/// Capacity across the host's real filesystems.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DiskTotals {
    pub size_mb: u64,
    pub used_mb: u64,
    pub avail_mb: u64,
    pub use_pct: u32,
}

/// Add up what a person means by "this machine's disk".
///
/// Not every row `df` prints: tmpfs and devtmpfs are RAM, and a squashfs
/// loop is a snap package, permanently 100% full, which would drag the
/// percentage up and the free space down for no reason. Only sources
/// under `/dev/` count, minus the loops.
///
/// And not every row twice: a bind mount and a btrfs subvolume each
/// report the whole device they live on, so counting both would double
/// a machine's size. First mount of a device wins.
///
/// A host whose root is ZFS or NFS reports no `/dev/` source and so
/// totals zero — the per-mount rows still show it, and a wrong total is
/// worse than none.
pub fn disk_totals(mounts: &[DiskMount]) -> DiskTotals {
    let mut seen: Vec<&str> = Vec::new();
    let mut t = DiskTotals::default();
    for m in mounts {
        if !m.source.starts_with("/dev/") || m.source.starts_with("/dev/loop") {
            continue;
        }
        if seen.contains(&m.source.as_str()) {
            continue;
        }
        seen.push(&m.source);
        t.size_mb += m.size_mb;
        t.used_mb += m.used_mb;
        t.avail_mb += m.avail_mb;
    }
    // Against size rather than used+avail: the reserved blocks only root
    // may touch belong to neither, and df's own percentage counts them
    // the same way.
    t.use_pct = if t.size_mb > 0 {
        ((t.used_mb as f64 / t.size_mb as f64) * 100.0).round() as u32
    } else {
        0
    };
    t
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct LoadAvg {
    pub one: f64,
    pub five: f64,
    pub fifteen: f64,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct SinceBoot {
    /// Total bytes received / sent across all non-loopback interfaces.
    pub net_rx_total: u64,
    pub net_tx_total: u64,
    /// Total bytes read / written across whole disks.
    pub disk_read_total: u64,
    pub disk_write_total: u64,
    /// Average CPU busy % since boot (from cumulative /proc/stat ticks).
    pub cpu_avg_pct: f64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CpuInfo {
    pub total_pct: f64,
    pub core_pct: Vec<f64>,
    /// Where the busy time went, as a share of the whole interval. These
    /// come from the same /proc/stat ticks `total_pct` is derived from —
    /// collapsing them into one "busy" number hid the two that matter
    /// most: iowait (waiting on disk) and steal (the hypervisor took it).
    pub user_pct: f64,
    pub system_pct: f64,
    pub iowait_pct: f64,
    pub steal_pct: f64,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct MemInfo {
    pub total_kb: u64,
    /// What a new allocation can actually get: free plus the reclaimable
    /// part of cache. The number to judge memory pressure by — "free"
    /// alone looks alarming on any box with a warm page cache.
    pub available_kb: u64,
    pub used_kb: u64,
    pub cached_kb: u64,
    pub free_kb: u64,
    pub swap_total_kb: u64,
    pub swap_used_kb: u64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NetworkInfo {
    pub iface: String,
    pub rx_bytes_per_sec: u64,
    pub tx_bytes_per_sec: u64,
    /// Running totals since boot, straight off /proc/net/dev. Counters
    /// rather than rates: a handful of drops an hour ago still matters,
    /// and a per-second rate would round it away to zero.
    pub rx_errors: u64,
    pub rx_dropped: u64,
    pub tx_errors: u64,
    pub tx_dropped: u64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProcessRow {
    pub pid: u32,
    pub cpu_pct: f64,
    pub mem_pct: f64,
    pub name: String,
    /// ps STAT, first letter only: R running, S sleeping, D in
    /// uninterruptible I/O — a D process is stuck on the device, which is
    /// the one state worth spotting by eye.
    pub state: String,
    pub rss_kb: u64,
    pub elapsed_secs: u64,
    /// Full command line. Two `java` rows are indistinguishable without it.
    pub cmdline: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DiskMount {
    /// The df "Filesystem" column. Kept because a capacity total has to
    /// tell a real block device from tmpfs, and one device mounted
    /// twice from two devices.
    pub source: String,
    pub target: String,
    pub size_mb: u64,
    pub used_mb: u64,
    pub avail_mb: u64,
    pub use_pct: u32,
    /// Inode use, which runs out on its own schedule: a filesystem full
    /// of small files refuses writes while df still reports free space.
    /// None when the filesystem does not report inodes (btrfs, tmpfs).
    pub inode_pct: Option<u32>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct DiskIo {
    pub read_bytes_per_sec: u64,
    pub write_bytes_per_sec: u64,
}

/// One block device's activity over the last interval — the three numbers
/// `iostat` is read for. A host-wide throughput total hides the case that
/// matters: a device at 100% util with a 200 ms await while the summed
/// transfer rate looks like nothing at all.
/// Pressure stall information for one resource: the share of the last
/// 10 / 60 / 300 seconds in which tasks were blocked on it. `some` counts
/// any task stalled, `full` counts every runnable task stalled at once —
/// `full` above zero means the box achieved nothing for that fraction of
/// the window.
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct PressureOne {
    pub some_avg10: f64,
    pub some_avg60: f64,
    pub full_avg10: f64,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Pressure {
    pub cpu: PressureOne,
    pub memory: PressureOne,
    pub io: PressureOne,
}

/// Paging rates. Swap being *occupied* is normal; swap being *moved* every
/// second is the box thrashing, and only the rate can tell them apart.
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Paging {
    pub swap_in_per_sec: f64,
    pub swap_out_per_sec: f64,
    /// Faults that had to reach disk.
    pub major_faults_per_sec: f64,
}

/// TCP socket counts by state, plus the retransmission rate. A climbing
/// CLOSE_WAIT is a connection leak in the application; throughput graphs
/// never show it.
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct TcpInfo {
    pub established: u64,
    pub time_wait: u64,
    pub close_wait: u64,
    pub listen: u64,
    pub syn_recv: u64,
    pub other: u64,
    /// Retransmitted segments as a share of segments sent, this interval.
    pub retrans_pct: f64,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct DeviceIo {
    pub name: String,
    /// Share of the interval the device had at least one request in
    /// flight. Near 100 means saturated.
    pub util_pct: f64,
    /// Mean time a request waited, queue time included, in ms.
    pub await_ms: f64,
    pub read_iops: f64,
    pub write_iops: f64,
    pub read_bytes_per_sec: u64,
    pub write_bytes_per_sec: u64,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfo {
    pub hostname: String,
    pub os: String,
    pub kernel: String,
    pub arch: String,
    pub uptime_secs: u64,
    pub cpu_model: String,
    pub virt: String,
    /// Whether `docker` is present in any form — the Containers tab only
    /// appears when true, so hosts without docker never see an empty tab.
    pub has_docker: bool,
    /// Docker is installed but the daemon is unreachable (no direct access and
    /// no passwordless sudo). The tab shows a "needs NOPASSWD sudo" hint
    /// instead of a container list.
    pub docker_denied: bool,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ContainerRow {
    pub name: String,
    pub image: String,
    /// "running" | "exited" | "restarting" | … (docker's State).
    pub state: String,
    /// True when a HEALTHCHECK reports healthy (parsed from Status text).
    pub healthy: Option<bool>,
    pub cpu_pct: f64,
    pub mem_used_bytes: u64,
    pub mem_limit_bytes: u64,
    /// "1.2MB / 0.4MB" and "40MB / 6MB" — kept as docker prints them.
    pub net_io: String,
    pub block_io: String,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct FailedUnit {
    pub unit: String,
    /// systemd Result: "exit-code" | "signal" | "timeout" | "core-dump" | …
    pub result: String,
    /// ExecMainStatus — the process's exit code (or signal number).
    pub exit_status: String,
    /// ActiveEnterTimestamp text, e.g. "Thu 2026-09-03 09:51:53 UTC".
    pub since: String,
    pub description: String,
}

// ── Internal delta-tracking types ───────────────────────────────────────────

#[derive(Clone, Debug)]
struct CpuTicks {
    user: u64, nice: u64, system: u64, idle: u64,
    iowait: u64, irq: u64, softirq: u64, steal: u64,
}

impl CpuTicks {
    fn total(&self) -> u64 {
        self.user + self.nice + self.system + self.idle
            + self.iowait + self.irq + self.softirq + self.steal
    }
    fn idle_total(&self) -> u64 { self.idle + self.iowait }
}

#[derive(Clone, Debug, Default)]
struct NetRaw {
    rx: u64, tx: u64,
    rx_errors: u64, rx_dropped: u64, tx_errors: u64, tx_dropped: u64,
}

#[derive(Clone, Debug, Default)]
struct DiskIoRaw { read_sectors: u64, write_sectors: u64 }

/// Per-device counters from one /proc/diskstats line, all monotonic.
#[derive(Clone, Debug, Default)]
struct DevRaw {
    reads: u64, read_sectors: u64, read_ms: u64,
    writes: u64, write_sectors: u64, write_ms: u64,
    io_ticks: u64,
}

struct PrevState {
    cpu_ticks: Vec<CpuTicks>,
    net: HashMap<String, NetRaw>,
    disk_io: DiskIoRaw,
    devs: HashMap<String, DevRaw>,
    vmstat: VmstatRaw,
    snmp: SnmpRaw,
    ts: std::time::Instant,
}

// ── Section extractor ────────────────────────────────────────────────────────

fn extract_section<'a>(output: &'a str, tag: &str) -> &'a str {
    let marker = format!("---{}---", tag);
    let start = match output.find(&marker) {
        Some(i) => i + marker.len(),
        None => return "",
    };
    let rest = output[start..].trim_start_matches('\n');
    match rest.find("\n---") {
        Some(end) => &rest[..end],
        None => rest,
    }
}

// ── Parse functions ──────────────────────────────────────────────────────────

fn parse_cpu_ticks(section: &str) -> Vec<CpuTicks> {
    section.lines()
        .filter(|l| l.starts_with("cpu"))
        .map(|l| {
            let n: Vec<u64> = l.split_whitespace().skip(1)
                .take(8).filter_map(|s| s.parse().ok()).collect();
            CpuTicks {
                user:    n.get(0).copied().unwrap_or(0),
                nice:    n.get(1).copied().unwrap_or(0),
                system:  n.get(2).copied().unwrap_or(0),
                idle:    n.get(3).copied().unwrap_or(0),
                iowait:  n.get(4).copied().unwrap_or(0),
                irq:     n.get(5).copied().unwrap_or(0),
                softirq: n.get(6).copied().unwrap_or(0),
                steal:   n.get(7).copied().unwrap_or(0),
            }
        }).collect()
}

fn cpu_delta(prev: &[CpuTicks], curr: &[CpuTicks]) -> CpuInfo {
    let calc = |p: &CpuTicks, c: &CpuTicks| -> f64 {
        let dt = c.total().saturating_sub(p.total());
        if dt == 0 { return 0.0; }
        let di = c.idle_total().saturating_sub(p.idle_total());
        ((dt.saturating_sub(di)) as f64 / dt as f64 * 100.0).clamp(0.0, 100.0)
    };
    let total_pct = prev.first().zip(curr.first())
        .map(|(p, c)| calc(p, c)).unwrap_or(0.0);
    let core_pct = prev.iter().skip(1).zip(curr.iter().skip(1))
        .map(|(p, c)| calc(p, c)).collect();
    let (user_pct, system_pct, iowait_pct, steal_pct) = prev.first().zip(curr.first())
        .map(|(p, c)| breakdown(p, c))
        .unwrap_or((0.0, 0.0, 0.0, 0.0));
    CpuInfo { total_pct, core_pct, user_pct, system_pct, iowait_pct, steal_pct }
}

/// Split one interval's ticks into the four shares worth naming, each as a
/// percentage of the whole interval. `nice` folds into user and the two
/// interrupt counters fold into system — they are real work by the same
/// owner, and four bands read better than seven.
fn breakdown(p: &CpuTicks, c: &CpuTicks) -> (f64, f64, f64, f64) {
    let dt = c.total().saturating_sub(p.total());
    if dt == 0 { return (0.0, 0.0, 0.0, 0.0); }
    let share = |a: u64, b: u64| (b.saturating_sub(a) as f64 / dt as f64 * 100.0).clamp(0.0, 100.0);
    (
        share(p.user + p.nice, c.user + c.nice),
        share(p.system + p.irq + p.softirq, c.system + c.irq + c.softirq),
        share(p.iowait, c.iowait),
        share(p.steal, c.steal),
    )
}

fn parse_meminfo(section: &str) -> MemInfo {
    let mut map: HashMap<&str, u64> = HashMap::new();
    for line in section.lines() {
        if let Some((key, rest)) = line.split_once(':') {
            let val: u64 = rest.split_whitespace().next()
                .and_then(|s| s.parse().ok()).unwrap_or(0);
            map.insert(key.trim(), val);
        }
    }
    let total     = *map.get("MemTotal").unwrap_or(&0);
    let free      = *map.get("MemFree").unwrap_or(&0);
    let available = *map.get("MemAvailable").unwrap_or(&0);
    let cached    = *map.get("Cached").unwrap_or(&0);
    let swap_total = *map.get("SwapTotal").unwrap_or(&0);
    let swap_free  = *map.get("SwapFree").unwrap_or(&0);
    MemInfo {
        total_kb: total,
        available_kb: available,
        used_kb: total.saturating_sub(available),
        cached_kb: cached,
        free_kb: free,
        swap_total_kb: swap_total,
        swap_used_kb: swap_total.saturating_sub(swap_free),
    }
}

fn parse_netdev_raw(section: &str) -> HashMap<String, NetRaw> {
    let mut map = HashMap::new();
    for line in section.lines().skip(2) {
        let line = line.trim();
        if let Some(colon) = line.find(':') {
            let iface = line[..colon].trim().to_string();
            let nums: Vec<u64> = line[colon + 1..].split_whitespace()
                .filter_map(|s| s.parse().ok()).collect();
            // /proc/net/dev columns: rx bytes packets errs drop fifo frame
            // compressed multicast, then tx bytes packets errs drop ...
            if nums.len() >= 12 {
                map.insert(iface, NetRaw {
                    rx: nums[0], tx: nums[8],
                    rx_errors: nums[2], rx_dropped: nums[3],
                    tx_errors: nums[10], tx_dropped: nums[11],
                });
            } else if nums.len() >= 9 {
                map.insert(iface, NetRaw { rx: nums[0], tx: nums[8], ..Default::default() });
            }
        }
    }
    map
}

fn net_delta(
    prev: &HashMap<String, NetRaw>,
    curr: &HashMap<String, NetRaw>,
    elapsed_secs: f64,
) -> Vec<NetworkInfo> {
    let mut result: Vec<NetworkInfo> = curr.iter()
        .filter(|(iface, _)| *iface != "lo")
        .filter_map(|(iface, c)| {
            prev.get(iface).map(|p| NetworkInfo {
                iface: iface.clone(),
                rx_bytes_per_sec: ((c.rx.saturating_sub(p.rx)) as f64 / elapsed_secs) as u64,
                tx_bytes_per_sec: ((c.tx.saturating_sub(p.tx)) as f64 / elapsed_secs) as u64,
                rx_errors: c.rx_errors,
                rx_dropped: c.rx_dropped,
                tx_errors: c.tx_errors,
                tx_dropped: c.tx_dropped,
            })
        }).collect();
    result.sort_by(|a, b| a.iface.cmp(&b.iface));
    result
}

/// `pid stat pcpu pmem rss etimes args` — six space-free fields then the
/// command line, which keeps its own spaces.
fn parse_ps(section: &str) -> Vec<ProcessRow> {
    section.lines()
        .filter(|l| !l.trim().is_empty())
        .filter_map(|l| {
            let (f, cmdline) = split_fields(l, 6)?;
            let pid: u32 = f[0].parse().ok()?;
            let stat = f[1];
            let cpu: f64 = f[2].parse().ok()?;
            let mem: f64 = f[3].parse().ok()?;
            let rss_kb: u64 = f[4].parse().unwrap_or(0);
            let elapsed_secs: u64 = f[5].parse().unwrap_or(0);
            let cmdline = cmdline.trim().to_string();
            Some(ProcessRow {
                pid,
                cpu_pct: cpu,
                mem_pct: mem,
                name: short_name(&cmdline),
                // Only the leading letter is the state; the rest are
                // modifier flags (s session leader, l threaded, + fg).
                state: stat.chars().next().map(String::from).unwrap_or_default(),
                rss_kb,
                elapsed_secs,
                cmdline,
            })
        }).collect()
}

/// Split `n` whitespace-separated fields off the front and return them
/// with whatever is left. `splitn` cannot do this: ps right-aligns its
/// columns, and `splitn` treats each space in a run as its own separator,
/// producing empty fields between them.
fn split_fields(line: &str, n: usize) -> Option<(Vec<&str>, &str)> {
    let mut rest = line.trim_start();
    let mut out = Vec::with_capacity(n);
    for _ in 0..n {
        let end = rest.find(char::is_whitespace)?;
        out.push(&rest[..end]);
        rest = rest[end..].trim_start();
    }
    Some((out, rest))
}

/// A short label for a row: the executable's basename, or the kernel
/// thread's bracketed name as-is.
fn short_name(cmdline: &str) -> String {
    let first = cmdline.split_whitespace().next().unwrap_or("");
    if first.starts_with('[') { return first.trim_matches(['[', ']']).to_string(); }
    first.rsplit('/').next().unwrap_or(first).to_string()
}

/// `/proc/pressure/<res>` holds a `some` line and, except for cpu, a
/// `full` line: `some avg10=0.00 avg60=0.00 avg300=0.00 total=0`.
fn parse_pressure(section: &str) -> Option<Pressure> {
    let mut out = Pressure::default();
    let mut seen = false;
    let mut cur: Option<&str> = None;
    for line in section.lines() {
        let line = line.trim();
        if let Some(res) = line.strip_prefix('@') { cur = Some(res); continue; }
        let Some(res) = cur else { continue };
        let kind = line.split_whitespace().next().unwrap_or("");
        if kind != "some" && kind != "full" { continue; }
        let field = |name: &str| -> f64 {
            line.split_whitespace()
                .find_map(|kv| kv.strip_prefix(name)?.parse::<f64>().ok())
                .unwrap_or(0.0)
        };
        let slot = match res { "cpu" => &mut out.cpu, "memory" => &mut out.memory, "io" => &mut out.io, _ => continue };
        if kind == "some" {
            slot.some_avg10 = field("avg10=");
            slot.some_avg60 = field("avg60=");
        } else {
            slot.full_avg10 = field("avg10=");
        }
        seen = true;
    }
    // A kernel without PSI prints nothing; report absence rather than zeros.
    seen.then_some(out)
}

#[derive(Clone, Debug, Default)]
struct VmstatRaw { pswpin: u64, pswpout: u64, pgmajfault: u64 }

fn parse_vmstat_raw(section: &str) -> VmstatRaw {
    let mut v = VmstatRaw::default();
    for line in section.lines() {
        let mut p = line.split_whitespace();
        let (Some(k), Some(n)) = (p.next(), p.next()) else { continue };
        let n: u64 = n.parse().unwrap_or(0);
        match k {
            "pswpin" => v.pswpin = n,
            "pswpout" => v.pswpout = n,
            "pgmajfault" => v.pgmajfault = n,
            _ => {}
        }
    }
    v
}

fn paging_delta(prev: &VmstatRaw, curr: &VmstatRaw, elapsed_secs: f64) -> Paging {
    if elapsed_secs <= 0.0 { return Paging::default(); }
    let rate = |a: u64, b: u64| b.saturating_sub(a) as f64 / elapsed_secs;
    Paging {
        // Pages are 4 KiB on every platform this runs on.
        swap_in_per_sec: rate(prev.pswpin, curr.pswpin),
        swap_out_per_sec: rate(prev.pswpout, curr.pswpout),
        major_faults_per_sec: rate(prev.pgmajfault, curr.pgmajfault),
    }
}

/// `ss -tan | awk | sort | uniq -c` output: a count and a state per line.
fn parse_sock(section: &str) -> TcpInfo {
    let mut t = TcpInfo::default();
    for line in section.lines() {
        let mut p = line.split_whitespace();
        let (Some(n), Some(state)) = (p.next(), p.next()) else { continue };
        let n: u64 = n.parse().unwrap_or(0);
        match state {
            "ESTAB" | "ESTABLISHED" => t.established += n,
            "TIME-WAIT" | "TIME_WAIT" => t.time_wait += n,
            "CLOSE-WAIT" | "CLOSE_WAIT" => t.close_wait += n,
            "LISTEN" => t.listen += n,
            "SYN-RECV" | "SYN_RECV" => t.syn_recv += n,
            _ => t.other += n,
        }
    }
    t
}

#[derive(Clone, Debug, Default)]
struct SnmpRaw { out_segs: u64, retrans_segs: u64 }

/// Two aligned lines: a header of column names, then the values.
fn parse_snmp_raw(section: &str) -> SnmpRaw {
    let lines: Vec<&str> = section.lines().filter(|l| l.starts_with("Tcp:")).collect();
    if lines.len() < 2 { return SnmpRaw::default(); }
    let keys: Vec<&str> = lines[0].split_whitespace().collect();
    let vals: Vec<&str> = lines[1].split_whitespace().collect();
    let get = |name: &str| -> u64 {
        keys.iter().position(|k| *k == name)
            .and_then(|i| vals.get(i))
            .and_then(|v| v.parse().ok())
            .unwrap_or(0)
    };
    SnmpRaw { out_segs: get("OutSegs"), retrans_segs: get("RetransSegs") }
}

fn retrans_pct(prev: &SnmpRaw, curr: &SnmpRaw) -> f64 {
    let out = curr.out_segs.saturating_sub(prev.out_segs);
    if out == 0 { return 0.0; }
    let re = curr.retrans_segs.saturating_sub(prev.retrans_segs);
    (re as f64 / out as f64 * 100.0).clamp(0.0, 100.0)
}

fn parse_size_mb(s: &str) -> u64 {
    if s == "0" { return 0; }
    let (num_s, unit) = s.split_at(s.len().saturating_sub(1));
    let n: f64 = num_s.parse().unwrap_or(0.0);
    match unit {
        "T" => (n * 1_048_576.0) as u64,
        "G" => (n * 1_024.0) as u64,
        "M" => n as u64,
        "K" => (n / 1_024.0) as u64,
        // No suffix is the normal case: `df -P` reports 1K blocks, and
        // this returns MB like every other arm. It used to divide by
        // 1_048_576, which is GB — so a 96 GB root filesystem reached
        // the disk page as "95 MB".
        _ => s.parse::<f64>().unwrap_or(0.0) as u64 / 1_024,
    }
}

fn parse_df(section: &str) -> Vec<DiskMount> {
    section.lines().skip(1)
        .filter(|l| !l.trim().is_empty())
        .filter_map(|l| {
            let p: Vec<&str> = l.split_whitespace().collect();
            if p.len() < 6 { return None; }
            let use_pct: u32 = p[4].trim_end_matches('%').parse().unwrap_or(0);
            Some(DiskMount {
                source: p[0].to_string(),
                target: p[5].to_string(),
                size_mb: parse_size_mb(p[1]),
                used_mb: parse_size_mb(p[2]),
                avail_mb: parse_size_mb(p[3]),
                use_pct,
                inode_pct: None,
            })
        }).collect()
}

/// Fold `df -Pi` percentages onto the mounts parsed from `df -P`, matched
/// by mount point. A filesystem with no inode concept reports "-".
fn merge_inodes(mounts: &mut [DiskMount], section: &str) {
    let mut by_target: HashMap<&str, u32> = HashMap::new();
    for line in section.lines().skip(1) {
        let p: Vec<&str> = line.split_whitespace().collect();
        if p.len() < 6 { continue; }
        if let Ok(pct) = p[4].trim_end_matches('%').parse::<u32>() {
            by_target.insert(p[5], pct);
        }
    }
    for m in mounts.iter_mut() {
        m.inode_pct = by_target.get(m.target.as_str()).copied();
    }
}

fn is_whole_disk(name: &str) -> bool {
    if name.starts_with("loop") || name.starts_with("ram") || name.starts_with("dm-") {
        return false;
    }
    if name.starts_with("nvme") {
        // nvme0n1 = whole disk; nvme0n1p1 = partition (has 'p' after 'n\d')
        return !name.rfind('p').map_or(false, |i| i > 4);
    }
    // sda, vda, hda: whole disk ends in letter; sda1 ends in digit
    !name.chars().last().map_or(false, |c| c.is_ascii_digit())
}

fn parse_diskstats_raw(section: &str) -> DiskIoRaw {
    let (mut rd, mut wr) = (0u64, 0u64);
    for line in section.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        if p.len() < 10 { continue; }
        if !is_whole_disk(p[2]) { continue; }
        rd += p[5].parse::<u64>().unwrap_or(0);   // rd_sectors
        wr += p[9].parse::<u64>().unwrap_or(0);   // wr_sectors
    }
    DiskIoRaw { read_sectors: rd, write_sectors: wr }
}

/// Per-device counters, keyed by device name. Field numbers follow
/// Documentation/admin-guide/iostats.rst: 3 reads, 5 read sectors,
/// 6 ms reading, 7 writes, 9 write sectors, 10 ms writing, 12 io_ticks
/// (1-based), which is why the indices below are one lower.
fn parse_devstats_raw(section: &str) -> HashMap<String, DevRaw> {
    let mut map = HashMap::new();
    for line in section.lines() {
        let p: Vec<&str> = line.split_whitespace().collect();
        if p.len() < 13 { continue; }
        if !is_whole_disk(p[2]) { continue; }
        let n = |i: usize| p[i].parse::<u64>().unwrap_or(0);
        map.insert(p[2].to_string(), DevRaw {
            reads: n(3), read_sectors: n(5), read_ms: n(6),
            writes: n(7), write_sectors: n(9), write_ms: n(10),
            io_ticks: n(12),
        });
    }
    map
}

/// Turn two sets of counters into per-device rates. Devices that did
/// nothing at all are dropped: a dozen idle loop devices would bury the
/// one that is busy.
fn devstats_delta(
    prev: &HashMap<String, DevRaw>,
    curr: &HashMap<String, DevRaw>,
    elapsed_secs: f64,
) -> Vec<DeviceIo> {
    if elapsed_secs <= 0.0 { return Vec::new(); }
    let mut out: Vec<DeviceIo> = curr.iter()
        .filter_map(|(name, c)| {
            let p = prev.get(name)?;
            let reads = c.reads.saturating_sub(p.reads);
            let writes = c.writes.saturating_sub(p.writes);
            let rd_sec = c.read_sectors.saturating_sub(p.read_sectors);
            let wr_sec = c.write_sectors.saturating_sub(p.write_sectors);
            let busy_ms = c.io_ticks.saturating_sub(p.io_ticks) as f64;
            let ios = reads + writes;
            // Mean wait across both directions; undefined with no I/O, so
            // report zero rather than a division by zero.
            let await_ms = if ios == 0 { 0.0 } else {
                (c.read_ms.saturating_sub(p.read_ms) + c.write_ms.saturating_sub(p.write_ms)) as f64
                    / ios as f64
            };
            if ios == 0 && busy_ms == 0.0 { return None; }
            Some(DeviceIo {
                name: name.clone(),
                util_pct: (busy_ms / (elapsed_secs * 1000.0) * 100.0).clamp(0.0, 100.0),
                await_ms,
                read_iops: reads as f64 / elapsed_secs,
                write_iops: writes as f64 / elapsed_secs,
                read_bytes_per_sec: ((rd_sec as f64 * 512.0) / elapsed_secs) as u64,
                write_bytes_per_sec: ((wr_sec as f64 * 512.0) / elapsed_secs) as u64,
            })
        }).collect();
    // Busiest first: the device in trouble should not need scrolling to.
    out.sort_by(|a, b| b.util_pct.partial_cmp(&a.util_pct).unwrap_or(std::cmp::Ordering::Equal));
    out
}

fn diskio_delta(prev: &DiskIoRaw, curr: &DiskIoRaw, elapsed_secs: f64) -> DiskIo {
    let rd = curr.read_sectors.saturating_sub(prev.read_sectors);
    let wr = curr.write_sectors.saturating_sub(prev.write_sectors);
    DiskIo {
        read_bytes_per_sec:  ((rd as f64 * 512.0) / elapsed_secs) as u64,
        write_bytes_per_sec: ((wr as f64 * 512.0) / elapsed_secs) as u64,
    }
}

fn parse_os_release(section: &str) -> Option<String> {
    let mut pretty: Option<String> = None;
    let mut name: Option<String> = None;
    for line in section.lines() {
        if let Some(rest) = line.strip_prefix("PRETTY_NAME=") {
            pretty = Some(rest.trim().trim_matches('"').to_string());
        } else if let Some(rest) = line.strip_prefix("NAME=") {
            name = Some(rest.trim().trim_matches('"').to_string());
        }
    }
    pretty.or(name).filter(|s| !s.is_empty())
}

fn parse_cpu_model(section: &str) -> String {
    section.lines().next()
        .and_then(|l| l.split_once(':').map(|(_, v)| v.trim().to_string()))
        .unwrap_or_default()
}

fn parse_virt(section: &str) -> String {
    section.lines().next().unwrap_or("").trim().to_string()
}

fn parse_uname_hostname(section: &str) -> (String, String, String, String) {
    let mut lines = section.lines().filter(|l| !l.trim().is_empty());
    let (uname_os, kernel, arch) = lines.next()
        .map(|l| {
            let p: Vec<&str> = l.split_whitespace().collect();
            (
                p.first().copied().unwrap_or("").to_string(),
                p.get(2).copied().unwrap_or("").to_string(),
                p.get(3).copied().unwrap_or("").to_string(),
            )
        })
        .unwrap_or_default();
    let hostname = lines.next().unwrap_or("").trim().to_string();
    (uname_os, kernel, arch, hostname)
}

fn parse_uptime_secs(section: &str) -> u64 {
    section.lines().next()
        .and_then(|l| l.split_whitespace().next())
        .and_then(|s| s.split('.').next())
        .and_then(|s| s.parse().ok())
        .unwrap_or(0)
}

/// /proc/loadavg: "0.14 0.22 0.31 1/234 5678" — first three are the
/// 1/5/15-minute averages. Returns None if the line is missing or malformed.
fn parse_loadavg(section: &str) -> Option<LoadAvg> {
    let mut p = section.split_whitespace();
    let one = p.next()?.parse().ok()?;
    let five = p.next()?.parse().ok()?;
    let fifteen = p.next()?.parse().ok()?;
    Some(LoadAvg { one, five, fifteen })
}

/// Turn docker's human sizes ("712MiB", "1.5GiB", "40MB") into bytes.
/// Docker mixes IEC (MiB) in MemUsage and SI (MB) elsewhere; handle both.
fn parse_docker_size(s: &str) -> u64 {
    let s = s.trim();
    let end = s.find(|c: char| c.is_alphabetic()).unwrap_or(s.len());
    let num: f64 = s[..end].trim().parse().unwrap_or(0.0);
    let unit = s[end..].trim().to_ascii_lowercase();
    let mult = match unit.as_str() {
        "b" | "" => 1.0,
        "kb" => 1e3, "kib" => 1024.0,
        "mb" => 1e6, "mib" => 1_048_576.0,
        "gb" => 1e9, "gib" => 1_073_741_824.0,
        "tb" => 1e12, "tib" => 1_099_511_627_776.0,
        _ => 1.0,
    };
    (num * mult) as u64
}

/// Merge `docker ps` (image / state / health) with `docker stats`
/// (live CPU / mem / IO) by container name.
fn parse_containers(ps: &str, stats: &str) -> Vec<ContainerRow> {
    use std::collections::HashMap;
    // stats: name \t cpu% \t "used / limit" \t netIO \t blockIO
    let mut metrics: HashMap<String, (f64, u64, u64, String, String)> = HashMap::new();
    for line in stats.lines() {
        let f: Vec<&str> = line.split('\t').collect();
        if f.len() < 5 { continue; }
        let cpu = f[1].trim_end_matches('%').trim().parse().unwrap_or(0.0);
        let (used, limit) = f[2].split_once('/')
            .map(|(a, b)| (parse_docker_size(a), parse_docker_size(b)))
            .unwrap_or((0, 0));
        metrics.insert(f[0].to_string(), (cpu, used, limit, f[3].trim().to_string(), f[4].trim().to_string()));
    }
    let mut out = Vec::new();
    for line in ps.lines() {
        let f: Vec<&str> = line.split('\t').collect();
        if f.len() < 4 { continue; }
        let name = f[0].to_string();
        let status = f[3];
        let healthy = if status.contains("(healthy)") { Some(true) }
            else if status.contains("(unhealthy)") { Some(false) }
            else { None };
        let m = metrics.remove(&name).unwrap_or((0.0, 0, 0, String::new(), String::new()));
        out.push(ContainerRow {
            name,
            image: f[1].to_string(),
            state: f[2].to_string(),
            healthy,
            cpu_pct: m.0,
            mem_used_bytes: m.1,
            mem_limit_bytes: m.2,
            net_io: m.3,
            block_io: m.4,
        });
    }
    out
}

/// One tab-separated line per failed unit:
/// unit \t Result \t ExecMainStatus \t ActiveEnterTimestamp \t Description
fn parse_failed_units(section: &str) -> Vec<FailedUnit> {
    section.lines().filter_map(|line| {
        let f: Vec<&str> = line.split('\t').collect();
        let unit = f.first()?.trim();
        if unit.is_empty() || !unit.contains('.') { return None; }
        Some(FailedUnit {
            unit: unit.to_string(),
            result: f.get(1).map(|s| s.trim()).unwrap_or("").to_string(),
            exit_status: f.get(2).map(|s| s.trim()).unwrap_or("").to_string(),
            since: f.get(3).map(|s| s.trim()).unwrap_or("").to_string(),
            description: f.get(4).map(|s| s.trim()).unwrap_or("").to_string(),
        })
    }).collect()
}

// ── Poll loop ────────────────────────────────────────────────────────────────

/// Aborts the wrapped task when dropped. Lets the docker sub-loop die with
/// the monitor task (whose future is dropped on abort) instead of leaking.
struct AbortOnDrop(tokio::task::AbortHandle);
impl Drop for AbortOnDrop {
    fn drop(&mut self) { self.0.abort(); }
}

/// Poll docker on its own cadence and cache the result. Runs only when the
/// host has docker; errors are swallowed so a transient docker hiccup just
/// keeps the last known containers.
async fn docker_loop(
    handle: RusshHandle,
    cmd: String,
    cache: std::sync::Arc<tokio::sync::Mutex<Vec<ContainerRow>>>,
    ready: std::sync::Arc<std::sync::atomic::AtomicBool>,
    interval: Duration,
) {
    loop {
        if let Ok(out) = exec_cmd(&handle, &cmd).await {
            let rows = parse_containers(
                extract_section(&out, "DOCKERPS"),
                extract_section(&out, "DOCKERSTATS"),
            );
            *cache.lock().await = rows;
            // Flip after the first fetch so the UI can show a loading state
            // until real container data (even zero containers) has landed.
            ready.store(true, std::sync::atomic::Ordering::Relaxed);
        }
        sleep(interval).await;
    }
}

pub fn start_poll_loop(
    conn_id: String,
    handle: RusshHandle,
    app: AppHandle,
    interval: Duration,
) -> tokio::task::AbortHandle {
    let jh = tokio::spawn(async move {
        run_monitor(conn_id, handle, app, interval).await;
    });
    jh.abort_handle()
}

async fn run_monitor(conn_id: String, handle: RusshHandle, app: AppHandle, interval: Duration) {
    // One-time init: static system info + Linux platform check in one round trip.
    let init = match exec_cmd(&handle, INIT_CMD).await {
        Ok(o) => o,
        Err(e) => {
            crate::log_warn!(
                crate::logs::categories::MONITOR, "init probe failed, host reported unsupported",
                "session": conn_id, "error": e.to_string(),
            );
            let _ = app.emit(EV_UNSUPPORTED, &conn_id);
            return;
        }
    };
    if extract_section(&init, "STAT").trim().is_empty() {
        crate::log_warn!(
            crate::logs::categories::MONITOR, "host has no /proc/stat, monitoring unsupported",
            "session": conn_id,
        );
        let _ = app.emit(EV_UNSUPPORTED, &conn_id);
        return;
    }
    let (uname_os, kernel, arch, hostname) =
        parse_uname_hostname(extract_section(&init, "UNAME"));
    let os = parse_os_release(extract_section(&init, "OSREL")).unwrap_or(uname_os);
    let cpu_model = parse_cpu_model(extract_section(&init, "CPUINFO"));
    let virt = parse_virt(extract_section(&init, "VIRT"));
    let docker_mode = DockerMode::parse(extract_section(&init, "DOCKERMODE"));
    let has_docker = docker_mode.present();
    let docker_denied = docker_mode == DockerMode::Denied;

    // Docker on a separate ≥5s loop; the main poll reads this cache so a
    // `docker stats` sample never delays CPU/mem/net. The guard aborts the
    // sub-loop when this task is dropped (monitor stopped). Only spawned when
    // we can actually read stats (plain or passwordless-sudo access).
    let container_cache = std::sync::Arc::new(tokio::sync::Mutex::new(Vec::<ContainerRow>::new()));
    let docker_ready = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let _docker_guard = if docker_mode.pollable() {
        let dh = handle.clone();
        let cmd = docker_cmd(docker_mode == DockerMode::Sudo);
        let cache = container_cache.clone();
        let ready = docker_ready.clone();
        let di = interval.max(Duration::from_secs(5));
        Some(AbortOnDrop(tokio::spawn(docker_loop(dh, cmd, cache, ready, di)).abort_handle()))
    } else {
        None
    };

    let mut prev: Option<PrevState> = None;
    let mut err_count: u8 = 0;

    loop {
        let output = match exec_cmd(&handle, POLL_CMD).await {
            Ok(o) => { err_count = 0; o }
            Err(e) => {
                err_count += 1;
                // Three consecutive failures ends the loop — log each one so
                // the Logs panel shows why the Monitor tab went quiet.
                crate::log_warn!(
                    crate::logs::categories::MONITOR, "poll failed",
                    "session": conn_id, "consecutive_failures": err_count,
                    "giving_up": err_count >= 3, "error": e.to_string(),
                );
                if err_count >= 3 { break; }
                sleep(interval).await;
                continue;
            }
        };

        let now = std::time::Instant::now();
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;

        let curr_cpu   = parse_cpu_ticks(extract_section(&output, "STAT"));
        let curr_net   = parse_netdev_raw(extract_section(&output, "NET"));
        let curr_disk  = parse_diskstats_raw(extract_section(&output, "DISKIO"));
        let curr_devs  = parse_devstats_raw(extract_section(&output, "DISKIO"));
        let curr_vm    = parse_vmstat_raw(extract_section(&output, "VMSTAT"));
        let curr_snmp  = parse_snmp_raw(extract_section(&output, "SNMP"));

        // Since-boot figures from the same cumulative counters. Net excludes
        // loopback; disk sectors are the conventional 512 bytes.
        let (net_rx_total, net_tx_total) = curr_net.iter()
            .filter(|(iface, _)| iface.as_str() != "lo")
            .fold((0u64, 0u64), |(rx, tx), (_, n)| (rx + n.rx, tx + n.tx));
        let cpu_avg_pct = curr_cpu.first().map(|c| {
            let total = c.total();
            if total == 0 { 0.0 } else {
                (total.saturating_sub(c.idle_total()) as f64 / total as f64) * 100.0
            }
        }).unwrap_or(0.0);
        let since_boot = SinceBoot {
            net_rx_total,
            net_tx_total,
            disk_read_total: curr_disk.read_sectors * 512,
            disk_write_total: curr_disk.write_sectors * 512,
            cpu_avg_pct,
        };
        let load = parse_loadavg(extract_section(&output, "LOADAVG"));

        let (cpu, network, disk_io, device_io, paging, retrans) = if let Some(ref p) = prev {
            let elapsed = now.duration_since(p.ts).as_secs_f64().max(0.001);
            (
                Some(cpu_delta(&p.cpu_ticks, &curr_cpu)),
                net_delta(&p.net, &curr_net, elapsed),
                diskio_delta(&p.disk_io, &curr_disk, elapsed),
                devstats_delta(&p.devs, &curr_devs, elapsed),
                paging_delta(&p.vmstat, &curr_vm, elapsed),
                retrans_pct(&p.snmp, &curr_snmp),
            )
        } else {
            (None, vec![], DiskIo::default(), Vec::new(), Paging::default(), 0.0)
        };

        let mut tcp = parse_sock(extract_section(&output, "SOCK"));
        tcp.retrans_pct = retrans;
        let mut disks = parse_df(extract_section(&output, "DF"));
        merge_inodes(&mut disks, extract_section(&output, "DFI"));
        let totals = disk_totals(&disks);

        let snapshot = MonitorSnapshot {
            connection_id: conn_id.clone(),
            ts,
            cpu,
            memory:    parse_meminfo(extract_section(&output, "MEM")),
            network,
            processes: parse_ps(extract_section(&output, "PS")),
            disks,
            disk_totals: totals,
            disk_io,
            device_io,
            system:    SystemInfo {
                hostname:    hostname.clone(),
                os:          os.clone(),
                kernel:      kernel.clone(),
                arch:        arch.clone(),
                uptime_secs: parse_uptime_secs(extract_section(&output, "UPTIME")),
                cpu_model:   cpu_model.clone(),
                virt:        virt.clone(),
                has_docker,
                docker_denied,
            },
            containers: if docker_mode.pollable() {
                container_cache.lock().await.clone()
            } else { Vec::new() },
            containers_loaded: !docker_mode.pollable() || docker_ready.load(std::sync::atomic::Ordering::Relaxed),
            failed_units: parse_failed_units(extract_section(&output, "FAILED")),
            pressure: parse_pressure(extract_section(&output, "PSI")),
            paging,
            tcp,
            load,
            since_boot,
        };

        prev = Some(PrevState {
            cpu_ticks: curr_cpu,
            net: curr_net,
            disk_io: curr_disk,
            devs: curr_devs,
            vmstat: curr_vm,
            snmp: curr_snmp,
            ts: now,
        });

        let _ = app.emit(EV_SNAPSHOT, &snapshot);
        sleep(interval).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ticks(user: u64, nice: u64, system: u64, idle: u64, iowait: u64, irq: u64, softirq: u64, steal: u64) -> CpuTicks {
        CpuTicks { user, nice, system, idle, iowait, irq, softirq, steal }
    }

    /// A box that looks idle by "busy %" but is spending a fifth of its
    /// time waiting on disk — the case a single number cannot express.
    #[test]
    fn cpu_breakdown_separates_waiting_from_working() {
        let p = ticks(0, 0, 0, 0, 0, 0, 0, 0);
        let c = ticks(10, 0, 5, 60, 20, 0, 0, 5);
        let (user, system, iowait, steal) = breakdown(&p, &c);
        assert_eq!(user, 10.0);
        assert_eq!(system, 5.0);
        assert_eq!(iowait, 20.0);
        assert_eq!(steal, 5.0);
    }

    #[test]
    fn cpu_breakdown_folds_nice_into_user_and_interrupts_into_system() {
        let p = ticks(0, 0, 0, 0, 0, 0, 0, 0);
        let c = ticks(10, 10, 5, 70, 0, 3, 2, 0);
        let (user, system, _, _) = breakdown(&p, &c);
        assert_eq!(user, 20.0, "user + nice");
        assert_eq!(system, 10.0, "system + irq + softirq");
    }

    #[test]
    fn cpu_breakdown_of_a_standstill_is_all_zero() {
        let p = ticks(5, 0, 5, 90, 0, 0, 0, 0);
        assert_eq!(breakdown(&p, &p), (0.0, 0.0, 0.0, 0.0));
    }

    /// major minor name reads rd_merged rd_sectors rd_ms writes wr_merged
    /// wr_sectors wr_ms in_flight io_ticks weighted
    fn diskstat(name: &str, reads: u64, rd_sec: u64, rd_ms: u64, writes: u64, wr_sec: u64, wr_ms: u64, io_ticks: u64) -> String {
        format!("   8       0 {name} {reads} 0 {rd_sec} {rd_ms} {writes} 0 {wr_sec} {wr_ms} 0 {io_ticks} 0")
    }

    #[test]
    fn device_io_reports_utilisation_await_and_iops() {
        let prev = parse_devstats_raw(&diskstat("sda", 0, 0, 0, 0, 0, 0, 0));
        // Over 2s: 100 reads + 100 writes, 400ms of total wait, device
        // busy for 1.8s of the 2s.
        let curr = parse_devstats_raw(&diskstat("sda", 100, 800, 150, 100, 800, 250, 1800));
        let devs = devstats_delta(&prev, &curr, 2.0);
        assert_eq!(devs.len(), 1);
        let d = &devs[0];
        assert_eq!(d.name, "sda");
        assert_eq!(d.util_pct, 90.0, "1.8s busy out of 2s");
        assert_eq!(d.await_ms, 2.0, "400ms over 200 requests");
        assert_eq!(d.read_iops, 50.0);
        assert_eq!(d.write_iops, 50.0);
        assert_eq!(d.read_bytes_per_sec, 800 * 512 / 2);
    }

    #[test]
    fn a_saturated_device_cannot_report_over_a_hundred_percent() {
        let prev = parse_devstats_raw(&diskstat("sda", 0, 0, 0, 0, 0, 0, 0));
        // io_ticks can outrun wall time on a multi-queue device.
        let curr = parse_devstats_raw(&diskstat("sda", 10, 0, 0, 0, 0, 0, 5000));
        assert_eq!(devstats_delta(&prev, &curr, 2.0)[0].util_pct, 100.0);
    }

    #[test]
    fn an_idle_device_is_left_out_rather_than_listed_at_zero() {
        let line = diskstat("sdb", 7, 1, 1, 7, 1, 1, 9);
        let same = parse_devstats_raw(&line);
        assert!(devstats_delta(&same, &same, 2.0).is_empty());
    }

    #[test]
    fn busiest_device_comes_first() {
        let z = format!("{}\n{}", diskstat("sda", 0, 0, 0, 0, 0, 0, 0), diskstat("vda", 0, 0, 0, 0, 0, 0, 0));
        let later = format!("{}\n{}", diskstat("sda", 10, 0, 0, 0, 0, 0, 200), diskstat("vda", 10, 0, 0, 0, 0, 0, 1900));
        let devs = devstats_delta(&parse_devstats_raw(&z), &parse_devstats_raw(&later), 2.0);
        assert_eq!(devs.iter().map(|d| d.name.as_str()).collect::<Vec<_>>(), ["vda", "sda"]);
    }

    #[test]
    fn partitions_and_loop_devices_stay_out_of_the_device_list() {
        let s = [diskstat("sda", 10, 0, 0, 0, 0, 0, 100),
                 diskstat("sda1", 10, 0, 0, 0, 0, 0, 100),
                 diskstat("loop0", 10, 0, 0, 0, 0, 0, 100)].join("\n");
        let raw = parse_devstats_raw(&s);
        assert_eq!(raw.keys().collect::<Vec<_>>(), ["sda"]);
    }

    #[test]
    fn a_request_free_interval_has_no_average_wait_to_report() {
        let prev = parse_devstats_raw(&diskstat("sda", 5, 0, 0, 5, 0, 0, 100));
        // Busy (io_ticks moved) but nothing completed: no division by zero.
        let curr = parse_devstats_raw(&diskstat("sda", 5, 0, 0, 5, 0, 0, 300));
        let d = &devstats_delta(&prev, &curr, 2.0)[0];
        assert_eq!(d.await_ms, 0.0);
        assert_eq!(d.util_pct, 10.0);
    }

    #[test]
    fn network_errors_and_drops_come_off_the_same_line() {
        // iface: rx_bytes packets errs drop fifo frame compressed multicast
        //        tx_bytes packets errs drop ...
        let section = "Inter-|   Receive\n face |bytes\n  eth0: 1000 10 3 7 0 0 0 0 2000 20 1 4 0 0 0 0";
        let raw = parse_netdev_raw(section);
        let e = raw.get("eth0").expect("eth0 parsed");
        assert_eq!((e.rx, e.tx), (1000, 2000));
        assert_eq!((e.rx_errors, e.rx_dropped), (3, 7));
        assert_eq!((e.tx_errors, e.tx_dropped), (1, 4));
    }

    #[test]
    fn counters_survive_into_the_reported_interface() {
        let section = "a\nb\n  eth0: 1000 10 3 7 0 0 0 0 2000 20 1 4 0 0 0 0";
        let prev = parse_netdev_raw("a\nb\n  eth0: 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0");
        let info = net_delta(&prev, &parse_netdev_raw(section), 2.0);
        assert_eq!(info[0].rx_dropped, 7);
        assert_eq!(info[0].rx_bytes_per_sec, 500);
    }

    #[test]
    fn pressure_reads_both_lines_for_each_resource() {
        let section = "@cpu
some avg10=1.50 avg60=0.80 avg300=0.20 total=123
@memory
some avg10=0.00 avg60=0.00 avg300=0.00 total=0
full avg10=0.00 avg60=0.00 avg300=0.00 total=0
@io
some avg10=31.70 avg60=18.40 avg300=5.10 total=99
full avg10=12.30 avg60=6.00 avg300=1.00 total=50";
        let p = parse_pressure(section).expect("PSI present");
        assert_eq!(p.cpu.some_avg10, 1.50);
        assert_eq!(p.cpu.some_avg60, 0.80);
        assert_eq!(p.io.some_avg10, 31.70);
        assert_eq!(p.io.full_avg10, 12.30, "full is the share where nothing ran at all");
        assert_eq!(p.memory.some_avg10, 0.0);
    }

    #[test]
    fn a_kernel_without_psi_reports_absence_not_zeroes() {
        // The shell loop still prints the @markers; the cats produce nothing.
        assert!(parse_pressure("@cpu
@memory
@io").is_none());
        assert!(parse_pressure("").is_none());
    }

    #[test]
    fn paging_turns_counters_into_rates() {
        let prev = parse_vmstat_raw("pswpin 100
pswpout 200
pgmajfault 50");
        let curr = parse_vmstat_raw("pswpin 100
pswpout 600
pgmajfault 70");
        let p = paging_delta(&prev, &curr, 2.0);
        assert_eq!(p.swap_in_per_sec, 0.0, "occupied swap is not moving swap");
        assert_eq!(p.swap_out_per_sec, 200.0);
        assert_eq!(p.major_faults_per_sec, 10.0);
    }

    #[test]
    fn socket_states_are_counted_by_name() {
        let section = "    142 ESTAB
   1204 TIME-WAIT
    317 CLOSE-WAIT
     24 LISTEN
      3 FIN-WAIT-1";
        let t = parse_sock(section);
        assert_eq!(t.established, 142);
        assert_eq!(t.time_wait, 1204);
        assert_eq!(t.close_wait, 317, "the one that means a connection leak");
        assert_eq!(t.listen, 24);
        assert_eq!(t.other, 3, "states without their own column still count");
    }

    #[test]
    fn a_host_without_ss_reports_no_sockets_rather_than_failing() {
        assert_eq!(parse_sock("").established, 0);
    }

    #[test]
    fn retransmission_is_a_share_of_what_was_sent() {
        let prev = parse_snmp_raw("Tcp: RtoAlgorithm OutSegs RetransSegs
Tcp: 1 1000 10");
        let curr = parse_snmp_raw("Tcp: RtoAlgorithm OutSegs RetransSegs
Tcp: 1 2000 18");
        // 8 retransmits out of 1000 new segments.
        assert!((retrans_pct(&prev, &curr) - 0.8).abs() < 1e-9);
    }

    #[test]
    fn a_silent_interval_has_no_retransmission_rate() {
        let same = parse_snmp_raw("Tcp: OutSegs RetransSegs
Tcp: 1000 10");
        assert_eq!(retrans_pct(&same, &same), 0.0);
    }

    #[test]
    fn inode_use_is_matched_to_its_mount() {
        let mut mounts = parse_df("Filesystem 1024-blocks Used Available Capacity Mounted on
/dev/sda1 100000 52000 48000 52% /
/dev/sdb1 40000 24000 16000 61% /var");
        merge_inodes(&mut mounts, "Filesystem Inodes IUsed IFree IUse% Mounted on
/dev/sda1 1000 140 860 14% /
/dev/sdb1 1000 970 30 97% /var");
        assert_eq!(mounts[0].inode_pct, Some(14));
        // Plenty of bytes left, almost no inodes — the write still fails.
        assert_eq!(mounts[1].use_pct, 61);
        assert_eq!(mounts[1].inode_pct, Some(97));
    }

    #[test]
    fn a_filesystem_without_inodes_reports_none() {
        let mut mounts = parse_df("H
tmpfs 1000 100 900 10% /run");
        merge_inodes(&mut mounts, "H
tmpfs - - - - /run");
        assert_eq!(mounts[0].inode_pct, None);
    }

    #[test]
    fn processes_keep_their_whole_command_line() {
        let section = "  1842 Dsl 18.2  1.4 1468320 8040 /usr/bin/java -Xmx1g -jar /opt/app/api.jar";
        let rows = parse_ps(section);
        assert_eq!(rows.len(), 1);
        let r = &rows[0];
        assert_eq!(r.pid, 1842);
        assert_eq!(r.state, "D", "only the leading letter; sl are modifiers");
        assert_eq!(r.cpu_pct, 18.2);
        assert_eq!(r.rss_kb, 1_468_320);
        assert_eq!(r.elapsed_secs, 8040);
        assert_eq!(r.name, "java");
        assert_eq!(r.cmdline, "/usr/bin/java -Xmx1g -jar /opt/app/api.jar",
            "two java processes are only distinguishable by this");
    }

    #[test]
    fn a_kernel_thread_keeps_its_bracketed_name() {
        let rows = parse_ps("   12 S 0.0 0.0 0 9000 [kworker/0:1-events]");
        assert_eq!(rows[0].name, "kworker/0:1-events");
    }

    #[test]
    fn memory_reports_what_is_actually_available() {
        let section = "MemTotal: 8000 kB\nMemFree: 500 kB\nMemAvailable: 5400 kB\nCached: 4100 kB\nSwapTotal: 4000 kB\nSwapFree: 2400 kB";
        let m = parse_meminfo(section);
        assert_eq!(m.total_kb, 8000);
        assert_eq!(m.available_kb, 5400, "not the 500 kB of free");
        assert_eq!(m.used_kb, 2600, "total minus available");
        assert_eq!(m.swap_used_kb, 1600);
    }
}

#[cfg(test)]
mod disk_total_tests {
    use super::{disk_totals, parse_df};

    /// What `df -Pl` really prints on an Ubuntu box with snaps: RAM
    /// filesystems, a dozen squashfs loops, and the root device mounted
    /// a second time for a bind.
    const DF: &str = "Filesystem     1024-blocks     Used Available Capacity Mounted on
tmpfs               803388     2104    801284       1% /run
/dev/sda2        100561780 49912212  45495016      53% /
tmpfs              4016932        0   4016932       0% /dev/shm
tmpfs                 5120        4      5116       1% /run/lock
/dev/sda1          1098632     6220   1092412       1% /boot/efi
/dev/loop0           65536    65536         0     100% /snap/core20/2318
/dev/loop1          128128   128128         0     100% /snap/docker/2915
/dev/sda2        100561780 49912212  45495016      53% /var/lib/docker/overlay
tmpfs               803384       12    803372       1% /run/user/0
";

    #[test]
    fn a_1k_block_count_reads_as_megabytes() {
        use super::parse_size_mb;
        // Regression: `df -P` prints 1K blocks with no suffix, and the
        // no-suffix arm divided by 1_048_576 — gigabytes under a name
        // that says megabytes, so every size on the disk page was a
        // thousandth of itself.
        assert_eq!(parse_size_mb("100561780"), 98204);
        assert_eq!(parse_size_mb("1048576"), 1024);
        // The suffixed arms already agreed on MB; they still do.
        assert_eq!(parse_size_mb("1G"), 1024);
        assert_eq!(parse_size_mb("512M"), 512);
        assert_eq!(parse_size_mb("2T"), 2_097_152);
    }

    #[test]
    fn adds_up_the_real_filesystems() {
        let t = disk_totals(&parse_df(DF));
        // sda2 (98217 MB) + sda1 (1073 MB), each counted once.
        assert_eq!(t.size_mb, 98204 + 1072);
        assert_eq!(t.used_mb, 48742 + 6);
    }

    #[test]
    fn ram_filesystems_are_not_disk() {
        let t = disk_totals(&parse_df(DF));
        // The four tmpfs rows hold ~4.7 GB between them; none of it is
        // on a disk, and /dev/shm sitting empty would flatter the total.
        assert!(t.size_mb < 100_000);
    }

    #[test]
    fn a_snap_does_not_make_the_disk_look_full() {
        let t = disk_totals(&parse_df(DF));
        // Every squashfs loop is 100% used by construction.
        assert_eq!(t.use_pct, 49);
    }

    #[test]
    fn one_device_mounted_twice_is_one_device() {
        let t = disk_totals(&parse_df(DF));
        let without_bind: Vec<_> = parse_df(DF).into_iter()
            .filter(|m| m.target != "/var/lib/docker/overlay").collect();
        assert_eq!(t, disk_totals(&without_bind));
    }

    #[test]
    fn a_host_with_no_block_devices_totals_nothing() {
        // ZFS and NFS report a pool or an export, not /dev/something.
        let df = "Filesystem 1024-blocks Used Available Capacity Mounted on
rpool/ROOT 100000000 50000000 50000000 50% /
";
        let t = disk_totals(&parse_df(df));
        assert_eq!(t.size_mb, 0);
        // Zero size must not divide: a wrong percentage is worse than none.
        assert_eq!(t.use_pct, 0);
    }
}
