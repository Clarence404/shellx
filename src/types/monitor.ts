export interface CpuInfo {
  totalPct: number;
  corePct: number[];
  /** Where the busy time went, as a share of the whole interval.
   *  iowait = waiting on disk, steal = the hypervisor took it. */
  userPct: number;
  systemPct: number;
  iowaitPct: number;
  stealPct: number;
}

export interface MemInfo {
  totalKb: number;
  /** Free plus the reclaimable part of cache — what an allocation can
   *  actually get, and the number to judge pressure by. */
  availableKb: number;
  usedKb: number;
  cachedKb: number;
  freeKb: number;
  swapTotalKb: number;
  swapUsedKb: number;
}

export interface NetworkInfo {
  iface: string;
  rxBytesPerSec: number;
  txBytesPerSec: number;
  /** Totals since boot, not rates: a few drops an hour ago still count. */
  rxErrors: number;
  rxDropped: number;
  txErrors: number;
  txDropped: number;
}

export interface ProcessRow {
  pid: number;
  cpuPct: number;
  memPct: number;
  name: string;
  /** ps STAT's first letter. D = stuck in uninterruptible I/O. */
  state: string;
  rssKb: number;
  elapsedSecs: number;
  /** Full command line — the only way to tell two `java` rows apart. */
  cmdline: string;
}

export interface DiskTotals {
  sizeMb: number;
  usedMb: number;
  availMb: number;
  usePct: number;
}

export interface DiskMount {
  /** The df "Filesystem" column — a device path, or tmpfs and friends. */
  source: string;
  target: string;
  sizeMb: number;
  usedMb: number;
  availMb: number;
  usePct: number;
  /** Inode use. Runs out independently of bytes; null when the
   *  filesystem has no inode concept. */
  inodePct: number | null;
}

export interface DiskIo {
  readBytesPerSec: number;
  writeBytesPerSec: number;
}

/** One block device over the last interval — what `iostat` is read for. */
export interface DeviceIo {
  name: string;
  /** Share of the interval with a request in flight; near 100 = saturated. */
  utilPct: number;
  /** Mean request wait including queue time, in ms. */
  awaitMs: number;
  readIops: number;
  writeIops: number;
  readBytesPerSec: number;
  writeBytesPerSec: number;
}

export interface SystemInfo {
  hostname: string;
  os: string;
  kernel: string;
  arch: string;
  uptimeSecs: number;
  cpuModel: string;
  virt: string;
  hasDocker: boolean;
  dockerDenied: boolean;
}

export interface ContainerRow {
  name: string;
  image: string;
  state: string;
  healthy: boolean | null;
  cpuPct: number;
  memUsedBytes: number;
  memLimitBytes: number;
  netIo: string;
  blockIo: string;
}

export interface FailedUnit {
  unit: string;
  result: string;
  exitStatus: string;
  since: string;
  description: string;
}

export interface LoadAvg {
  one: number;
  five: number;
  fifteen: number;
}

export interface SinceBoot {
  netRxTotal: number;
  netTxTotal: number;
  diskReadTotal: number;
  diskWriteTotal: number;
  cpuAvgPct: number;
}

/** Share of a window in which tasks were stalled on a resource.
 *  `fullAvg10` counts the time *every* runnable task was stalled. */
export interface PressureOne {
  someAvg10: number;
  someAvg60: number;
  fullAvg10: number;
}

export interface Pressure {
  cpu: PressureOne;
  memory: PressureOne;
  io: PressureOne;
}

/** Paging rates: swap being occupied is normal, swap being moved is not. */
export interface Paging {
  swapInPerSec: number;
  swapOutPerSec: number;
  majorFaultsPerSec: number;
}

export interface TcpInfo {
  established: number;
  timeWait: number;
  closeWait: number;
  listen: number;
  synRecv: number;
  other: number;
  retransPct: number;
}

export interface MonitorSnapshot {
  connectionId: string;
  ts: number;
  cpu: CpuInfo | null;
  memory: MemInfo;
  network: NetworkInfo[];
  processes: ProcessRow[];
  disks: DiskMount[];
  diskTotals: DiskTotals;
  diskIo: DiskIo;
  /** Per-device I/O, busiest first. Empty on the first sample. */
  deviceIo: DeviceIo[];
  system: SystemInfo;
  containers: ContainerRow[];
  containersLoaded: boolean;
  failedUnits: FailedUnit[];
  /** Null on kernels without PSI (pre-4.20). */
  pressure: Pressure | null;
  paging: Paging;
  tcp: TcpInfo;
  load: LoadAvg | null;
  sinceBoot: SinceBoot;
}
