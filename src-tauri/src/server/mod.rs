use std::sync::Mutex;

use actix_cors::Cors;
use actix_web::{
    dev::ServerHandle,
    middleware::{self, from_fn},
    web, App, HttpServer,
};
use lazy_static::lazy_static;
use tauri::{AppHandle, Manager};

mod error;
mod handler;
mod middlewares;
mod response;
mod token;

use middlewares::{auth::Auth, global_error::error_handler, not_found::not_found};

lazy_static! {
    static ref APP_ROUTES: Vec<String> = vec!["/auth", "/stop", "/ping", "/remark/create"]
        .iter()
        .map(|route| "/api".to_string() + route)
        .collect();
}

pub struct AppState {
    app: Mutex<AppHandle>,
    secret: Mutex<String>,
}

#[actix_web::main]
pub async fn init(app: AppHandle, port: u16) -> std::io::Result<()> {
    let secret = load_or_create_secret(&app);

    let tauri_app = web::Data::new(AppState {
        app: Mutex::new(app),
        secret: Mutex::new(secret.clone()),
    });

    let stop_handle = web::Data::new(StopHandle::default());

    let server = HttpServer::new({
        let stop_handle = stop_handle.clone();
        move || {
            App::new()
                .app_data(tauri_app.clone())
                .app_data(stop_handle.clone())
                .wrap(middleware::Logger::default())
                .wrap(error_handler())
                .wrap(Auth {
                    secret: secret.clone(),
                    allows: vec![
                        "/api/auth".to_string(),
                        "/api/stop".to_string(),
                        "/api/ping".to_string(),
                        "/api/vscode/focus".to_string(),  // VSCode 焦点推送不需要认证
                    ],
                })
                .wrap(from_fn(not_found))
                .wrap(Cors::permissive())
                .service(
                    web::scope("/api")
                        .service(handler::auth)
                        .service(handler::create_remark)
                        .service(handler::stop)
                        .service(handler::ping)
                        .service(handler::vscode_focus)
                        .service(handler::get_vscode_focus),
                )
        }
    })
    .disable_signals()
    // Only listen on loopback (IPv4 + IPv6 when available). The API exposes the
    // current VS Code workspace and a stop endpoint, so it must not be reachable
    // from other machines on the network.
    .bind(("localhost", port))?
    .run();

    stop_handle.register(server.handle());

    server.await
}

/// Per-installation JWT secret, generated once and stored in the app config dir.
/// Replaces the old compile-time `JWT_SECRET` from `.env`, which baked the same
/// secret into every binary and made a local `.env` mandatory for building.
fn load_or_create_secret(app: &AppHandle) -> String {
    let path = app
        .path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join("api-secret"));
    if let Some(path) = &path {
        if let Ok(existing) = std::fs::read_to_string(path) {
            let existing = existing.trim().to_string();
            if existing.len() >= 32 {
                return existing;
            }
        }
    }
    let mut bytes = [0u8; 32];
    getrandom::getrandom(&mut bytes).expect("failed to generate API secret");
    let secret: String = bytes.iter().map(|b| format!("{:02x}", b)).collect();
    if let Some(path) = &path {
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Err(e) = std::fs::write(path, &secret) {
            log::warn!("failed to persist API secret: {}", e);
        }
    }
    secret
}

#[derive(Default)]
struct StopHandle {
    inner: Mutex<Option<ServerHandle>>,
}

impl StopHandle {
    /// Sets the server handle to stop.
    fn register(&self, handle: ServerHandle) {
        *self.inner.lock().unwrap() = Some(handle);
    }

    /// Sends stop signal through contained server handle.
    async fn stop(&self, graceful: bool) {
        #[allow(clippy::let_underscore_future)]
        let inner = self.inner.lock();
        let _ = inner.unwrap().as_ref().unwrap().stop(graceful).await;
    }
}
