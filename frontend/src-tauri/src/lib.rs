use std::{
    net::TcpStream,
    process::{Child, Command},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};

const BACKEND_PORT: u16 = 8765;

#[allow(dead_code)]
struct Backend(Arc<Mutex<Option<Child>>>);

fn project_root() -> std::path::PathBuf {
    // src-tauri/ is two levels below the project root
    std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(|p| p.parent())
        .expect("Cannot resolve project root from CARGO_MANIFEST_DIR")
        .to_path_buf()
}

fn port_open() -> bool {
    TcpStream::connect(("127.0.0.1", BACKEND_PORT)).is_ok()
}

/// Poll until the backend TCP port accepts connections, or `timeout` elapses.
/// Returns true if the backend came up in time.
fn wait_for_backend(timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if port_open() {
            // Small extra delay so uvicorn finishes initializing all routes
            thread::sleep(Duration::from_millis(300));
            return true;
        }
        thread::sleep(Duration::from_millis(150));
    }
    false
}

#[tauri::command]
fn open_in_default_app(target: String) -> Result<(), String> {
    if target.trim().is_empty() {
        return Err("Cannot open an empty target".into());
    }

    #[cfg(target_os = "macos")]
    let mut command = {
        let mut cmd = Command::new("open");
        cmd.arg(&target);
        cmd
    };

    #[cfg(target_os = "linux")]
    let mut command = {
        let mut cmd = Command::new("xdg-open");
        cmd.arg(&target);
        cmd
    };

    #[cfg(target_os = "windows")]
    let mut command = {
        let mut cmd = Command::new("cmd");
        cmd.args(["/C", "start", "", &target]);
        cmd
    };

    command
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Failed to open target in default app: {error}"))
}

pub fn run() {
    let backend: Arc<Mutex<Option<Child>>> = Arc::new(Mutex::new(None));
    let backend_setup = Arc::clone(&backend);
    let backend_exit = Arc::clone(&backend);

    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![open_in_default_app])
        .setup(move |_app| {
            // If a backend is already running (e.g. started manually), skip spawning.
            if port_open() {
                return Ok(());
            }

            let root = project_root();

            // In debug builds add --reload so Python code changes apply without restarting Tauri.
            let mut args: Vec<&str> = vec![
                "-m", "uvicorn", "app.main:app",
                "--host", "127.0.0.1",
                "--port", "8765",
            ];
            if cfg!(debug_assertions) {
                args.push("--reload");
            }

            match Command::new("python3").args(&args).current_dir(&root).spawn() {
                Ok(child) => {
                    *backend_setup.lock().unwrap() = Some(child);
                    if !wait_for_backend(Duration::from_secs(30)) {
                        eprintln!("[paper-reader] backend did not respond within 30 s");
                    }
                }
                Err(e) => eprintln!("[paper-reader] failed to spawn backend: {e}"),
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error building tauri application")
        .run(move |_app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Ok(mut guard) = backend_exit.lock() {
                    if let Some(mut child) = guard.take() {
                        let _ = child.kill();
                        let _ = child.wait();
                    }
                }
            }
        });
}
