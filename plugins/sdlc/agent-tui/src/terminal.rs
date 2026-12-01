use std::collections::{HashMap, VecDeque};
use std::fs::File;
use std::io::{self, Read, Write};
use std::os::fd::{AsRawFd, FromRawFd};
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

const BUFFER_LIMIT: usize = 512 * 1024;

#[derive(Default)]
struct Output {
    bytes: VecDeque<u8>,
    closed: bool,
}

struct Session {
    shell: Child,
    master: File,
    input: mpsc::SyncSender<Vec<u8>>,
    output: Arc<Mutex<Output>>,
    touched: Instant,
}

impl Drop for Session {
    fn drop(&mut self) {
        // The shell owns the process group. Closing the PTY also hangs up
        // any foreground job which moved to a separate process group.
        unsafe { libc::kill(-(self.shell.id() as i32), libc::SIGHUP) };
        let _ = self.shell.kill();
        let _ = self.shell.wait();
    }
}

#[derive(Default)]
pub(crate) struct Terminals {
    sessions: HashMap<String, Session>,
}

impl Terminals {
    pub fn start(&mut self, directory: &Path, size: (u16, u16)) -> io::Result<String> {
        self.expire();
        if self.sessions.len() >= 8 {
            return Err(io::Error::other("Đã mở quá nhiều terminal."));
        }
        let mut entropy = [0; 24];
        File::open("/dev/urandom")?.read_exact(&mut entropy)?;
        let id: String = entropy.iter().map(|byte| format!("{byte:02x}")).collect();
        let (master, slave) = open_pty(size)?;
        let reader = master.try_clone()?;
        let mut writer = master.try_clone()?;

        let shell = std::env::var_os("SHELL")
            .filter(|shell| Path::new(shell).is_absolute())
            .unwrap_or_else(|| "/bin/bash".into());
        let mut command = Command::new(shell);
        command.arg("-i")
            .env("TERM", "xterm-256color")
            .current_dir(directory)
            .stdin(Stdio::from(slave.try_clone()?))
            .stdout(Stdio::from(slave.try_clone()?))
            .stderr(Stdio::from(slave));
        // Only async-signal-safe system calls run in the child before exec.
        unsafe {
            command.pre_exec(|| {
                if libc::setsid() == -1 || libc::ioctl(0, libc::TIOCSCTTY, 0) == -1 {
                    return Err(io::Error::last_os_error());
                }
                Ok(())
            });
        }
        let shell = command.spawn()?;
        let output = Arc::new(Mutex::new(Output::default()));
        let shared = Arc::clone(&output);
        thread::spawn(move || read_output(reader, &shared));
        let (input, commands) = mpsc::sync_channel::<Vec<u8>>(64);
        thread::spawn(move || {
            while let Ok(bytes) = commands.recv() {
                if writer.write_all(&bytes).is_err() {
                    break;
                }
            }
        });
        self.sessions.insert(id.clone(), Session { shell, master, input, output, touched: Instant::now() });
        Ok(id)
    }

    pub fn expire(&mut self) {
        self.sessions.retain(|_, session| session.touched.elapsed() < Duration::from_secs(300));
    }

    fn session(&mut self, id: &str) -> io::Result<&mut Session> {
        let session = self.sessions.get_mut(id).ok_or_else(|| io::Error::other("Phiên terminal đã đóng."))?;
        session.touched = Instant::now();
        Ok(session)
    }

    pub fn input(&mut self, id: &str, input: &[u8]) -> io::Result<()> {
        self.session(id)?.input.try_send(input.to_vec()).map_err(io::Error::other)
    }

    pub fn resize(&mut self, id: &str, size: (u16, u16)) -> io::Result<()> {
        let fd = self.session(id)?.master.as_raw_fd();
        let size = winsize(size);
        if unsafe { libc::ioctl(fd, libc::TIOCSWINSZ, &size) } == -1 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    pub fn output(&mut self, id: &str) -> io::Result<(Vec<u8>, bool)> {
        let (bytes, closed) = {
            let mut output = self.session(id)?.output.lock().unwrap();
            (output.bytes.drain(..).collect(), output.closed)
        };
        if closed {
            self.close(id);
        }
        Ok((bytes, closed))
    }

    pub fn close(&mut self, id: &str) {
        self.sessions.remove(id);
    }
}

fn winsize((columns, rows): (u16, u16)) -> libc::winsize {
    libc::winsize { ws_row: rows, ws_col: columns, ws_xpixel: 0, ws_ypixel: 0 }
}

fn open_pty(size: (u16, u16)) -> io::Result<(File, File)> {
    let mut master = -1;
    let mut slave = -1;
    let size = winsize(size);
    if unsafe { libc::openpty(&mut master, &mut slave, std::ptr::null_mut(), std::ptr::null(), &size) } == -1 {
        return Err(io::Error::last_os_error());
    }
    let master = unsafe { File::from_raw_fd(master) };
    let slave = unsafe { File::from_raw_fd(slave) };
    for file in [&master, &slave] {
        if unsafe { libc::fcntl(file.as_raw_fd(), libc::F_SETFD, libc::FD_CLOEXEC) } == -1 {
            return Err(io::Error::last_os_error());
        }
    }
    Ok((master, slave))
}

fn read_output(mut reader: File, shared: &Mutex<Output>) {
    let mut chunk = [0; 8192];
    loop {
        match reader.read(&mut chunk) {
            Ok(0) => break,
            Ok(count) => {
                let mut output = shared.lock().unwrap();
                let excess = (output.bytes.len() + count).saturating_sub(BUFFER_LIMIT);
                output.bytes.drain(..excess);
                output.bytes.extend(&chunk[..count]);
            }
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(_) => break,
        }
    }
    shared.lock().unwrap().closed = true;
}
