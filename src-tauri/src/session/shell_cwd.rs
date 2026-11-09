//! Where the interactive shell currently is, asked without touching it.
//!
//! The terminal's `cd` happens inside a process on the far side; nothing
//! about it reaches this client. But `exec_cmd` opens a second channel on
//! the *same* TCP connection, and sshd hands every channel on a
//! connection the same `SSH_CONNECTION` value — client port included. So
//! a probe can recognise its own connection's processes in `/proc` and
//! read the shell's `cwd` link, with no shell hook to install and no
//! root needed, since it only ever reads its own user's processes.
//!
//! One shellx session is one `SshProtocol::connect`, so there is exactly
//! one interactive shell to find. Anything the shell launched (an editor,
//! a pager) shares its terminal, so the shell is picked out as the
//! tty-attached process whose own parent has no tty — the sshd that
//! forked it.
//!
//! Linux only. A BSD or macOS host has no `/proc` and the probe returns
//! nothing, which callers treat as "leave the file browser where it is".

use crate::error::Result;
use crate::protocol::ssh::exec_cmd;
use crate::protocol::RusshHandle;
use crate::session::manager::SessionManager;
use crate::session::ConnectionId;

/// Printed on stdout: the shell's working directory, or nothing at all.
/// Written for `sh`, not bash — busybox and dash both run it.
const PROBE: &str = r#"
C="$SSH_CONNECTION"
[ -n "$C" ] || exit 0
L=''
for d in /proc/[0-9]*; do
  p=${d#/proc/}
  tr '\0' '\n' < "$d/environ" 2>/dev/null | grep -aqxF "SSH_CONNECTION=$C" || continue
  s=$(sed 's/.*) //' "$d/stat" 2>/dev/null) || continue
  set -- $s
  [ "$5" = 0 ] && continue
  L="$L $p:$2"
done
for e in $L; do
  p=${e%%:*}
  pp=${e##*:}
  parent=0
  for e2 in $L; do
    [ "${e2%%:*}" = "$pp" ] && parent=1 && break
  done
  [ "$parent" = 0 ] && { readlink "/proc/$p/cwd"; exit 0; }
done
exit 0
"#;

/// The shell's working directory, or `None` when it cannot be known —
/// a host without `/proc`, a probe that found nothing, a path that no
/// longer exists. Never an error the caller has to handle: this decides
/// where a file listing opens, and failing to know is not a failure.
pub(crate) async fn shell_cwd(handle: &RusshHandle) -> Option<String> {
    let out = exec_cmd(handle, PROBE).await.ok()?;
    parse_cwd(&out)
}

/// Pull the path out of the probe's stdout.
fn parse_cwd(out: &str) -> Option<String> {
    let line = out.lines().next()?.trim();
    // Absolute only: anything else means the probe printed a diagnostic
    // rather than a path, and a relative path has no meaning over SFTP.
    if !line.starts_with('/') {
        return None;
    }
    // `readlink` marks an unlinked directory; there is nothing to list.
    if line.ends_with(" (deleted)") {
        return None;
    }
    Some(line.to_string())
}

/// Resolve the shell's directory for one session, or `None`.
pub(crate) async fn session_shell_cwd(
    mgr: &SessionManager,
    id: ConnectionId,
) -> Result<Option<String>> {
    let Some(handle) = mgr.get_ssh_handle(id).await else {
        return Ok(None);
    };
    Ok(shell_cwd(&handle).await)
}

#[cfg(test)]
mod tests {
    use super::parse_cwd;

    #[test]
    fn takes_the_path_the_probe_printed() {
        assert_eq!(parse_cwd("/root/obe\n").as_deref(), Some("/root/obe"));
    }

    #[test]
    fn tolerates_a_trailing_newline_or_none() {
        assert_eq!(parse_cwd("/srv").as_deref(), Some("/srv"));
        assert_eq!(parse_cwd("/srv\r\n").as_deref(), Some("/srv"));
    }

    #[test]
    fn a_path_with_spaces_survives_whole() {
        assert_eq!(parse_cwd("/home/a b/c\n").as_deref(), Some("/home/a b/c"));
    }

    #[test]
    fn nothing_found_is_nothing_returned() {
        assert_eq!(parse_cwd(""), None);
        assert_eq!(parse_cwd("\n"), None);
    }

    #[test]
    fn a_shell_diagnostic_is_not_a_path() {
        // A host without /proc answers on stdout in all sorts of ways;
        // none of them start with a slash.
        assert_eq!(parse_cwd("sh: /proc: No such file or directory\n"), None);
        assert_eq!(parse_cwd("exit 0\n"), None);
    }

    #[test]
    fn a_deleted_directory_is_no_directory() {
        assert_eq!(parse_cwd("/tmp/gone (deleted)\n"), None);
    }

    #[test]
    fn only_the_first_line_counts() {
        // Anything the probe's own shell chose to add afterwards is not
        // part of the answer.
        assert_eq!(parse_cwd("/var/log\nsh: warning\n").as_deref(), Some("/var/log"));
    }
}
