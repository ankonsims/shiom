#[cfg(mobile)]
mod mobile;

mod database;
mod error;
mod module;
mod server;

use std::{
    collections::HashMap,
    env::{current_dir, current_exe},
    path::PathBuf,
    sync::{Mutex, atomic::{AtomicBool, Ordering}},
    thread,
    time::Duration,
};

use anyhow::anyhow;
use database::{service, service::DailyStatus};
use lazy_static::lazy_static;
use parse_changelog::Changelog;
use reqwest::StatusCode;
use runas::Command as SudoCommand;
use sea_orm::DatabaseConnection;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_log::{Target, TargetKind, TimezoneStrategy};
use tauri_plugin_shion_sql::{DbInstances, Migration, MigrationKind};
use tauri_plugin_store::StoreExt;
use tauri_plugin_window_state::{StateFlags, WindowExt};
use zip_extensions::{zip_create_from_directory, zip_extract};

pub use error::Result;
use module::{
    autostart,
    obsidian::{self, ObsidianGroup, ObsidianNote, SearchItem},
};

lazy_static! {
    static ref SERVER_PORT: Mutex<u16> = Mutex::new(15785);
    static ref WINDOW_MONITOR_RUNNING: AtomicBool = AtomicBool::new(false);
}

/// 窗口变化事件的数据结构
#[derive(Clone, serde::Serialize)]
struct WindowChangedPayload {
    title: String,
    path: String,
    name: String,
    #[serde(rename = "processId")]
    process_id: u32,
}

#[derive(Clone, serde::Serialize)]
struct Payload {
    args: Vec<String>,
    cwd: String,
}

fn show_window(app: &AppHandle, label: &str) -> tauri::Result<()> {
    let window = app.get_webview_window(label).unwrap();
    let is_visible = window.is_visible()?;
    if is_visible {
        window.unminimize()?;
    } else {
        window.show()?;
    }
    window.set_focus()?;
    Ok(())
}

fn get_autostart_bin() -> String {
    let path = if tauri::is_dev() {
        let dir = current_dir().unwrap();
        dir.join("../src-autostart/target/debug/autostart.exe")
    } else {
        let exe = current_exe().unwrap();
        // bug: https://github.com/tauri-apps/tauri/pull/10293
        exe.join("../bin/autostart.exe/autostart.exe")
    };
    path.to_str().unwrap().to_string()
}

pub async fn get_db(app: &AppHandle) -> DatabaseConnection {
    let instances = app.state::<DbInstances>();
    let instances = instances.inner().0.lock().await;
    let db = instances.get("sqlite:data.db").unwrap();
    db.clone()
}

fn start_server(app_handle: &AppHandle, server_port: u16) {
    *SERVER_PORT.lock().unwrap() = server_port;
    let boxed_app_handle = Box::new(app_handle.clone());
    thread::spawn(move || server::init(*boxed_app_handle, server_port).unwrap());
}

/// 启动窗口变化监控（后台线程，100ms 轮询）
fn start_window_monitor(app_handle: AppHandle) {
    use x_win::get_active_window;
    use std::panic;
    
    // 如果已经在运行，不重复启动
    if WINDOW_MONITOR_RUNNING.load(Ordering::SeqCst) {
        println!("[x-win] ⚠️ Window monitor already running, skipping");
        return;
    }
    WINDOW_MONITOR_RUNNING.store(true, Ordering::SeqCst);
    
    thread::spawn(move || {
        // 捕获线程 panic
        let result = panic::catch_unwind(panic::AssertUnwindSafe(|| {
            println!("[x-win] 🚀 Window monitor thread started");
            let mut last_title: Option<String> = None;
            let mut last_path: Option<String> = None;
            let mut poll_count: u64 = 0;
            let mut error_count: u32 = 0;
            
            loop {
                if !WINDOW_MONITOR_RUNNING.load(Ordering::SeqCst) {
                    break;
                }
                
                poll_count += 1;
                // 每10秒输出一次心跳日志（100次轮询 * 100ms = 10秒）
                if poll_count % 100 == 0 {
                    println!("[x-win] 💓 Heartbeat: poll_count={}, errors={}, last_path={:?}", 
                        poll_count, error_count, last_path);
                }
                
                match get_active_window() {
                    Ok(window) => {
                        error_count = 0; // 重置错误计数
                        let title_changed = last_title.as_ref() != Some(&window.title);
                        let path_changed = last_path.as_ref() != Some(&window.info.path);
                        
                        // 只在标题或程序变化时发送事件
                        if title_changed || path_changed {
                            // 详细输出到终端
                            if path_changed {
                                println!("[x-win] 🔄 程序切换: {} -> {}", 
                                    last_path.as_deref().unwrap_or("(none)"),
                                    window.info.path
                                );
                            }
                            if title_changed {
                                // 安全截断 UTF-8 字符串，避免在中文字符中间切断
                                let short_title = if window.title.chars().count() > 50 {
                                    let truncated: String = window.title.chars().take(50).collect();
                                    format!("{}...", truncated)
                                } else {
                                    window.title.clone()
                                };
                                println!("[x-win] 📝 标题变化: {} | {}", window.info.name, short_title);
                            }
                            
                            let payload = WindowChangedPayload {
                                title: window.title.clone(),
                                path: window.info.path.clone(),
                                name: window.info.name.clone(),
                                process_id: window.info.process_id,
                            };
                            
                            // 发送事件到前端
                            if let Err(e) = app_handle.emit("window-changed", payload) {
                                println!("[x-win] ❌ Failed to emit: {:?}", e);
                            }
                            
                            last_title = Some(window.title);
                            last_path = Some(window.info.path);
                        }
                    }
                    Err(e) => {
                        error_count += 1;
                        // 只在前几次错误时输出，避免日志刷屏
                        if error_count <= 5 || error_count % 100 == 0 {
                            println!("[x-win] ⚠️ Get window error (count={}): {:?}", error_count, e);
                        }
                    }
                }
                
                // 100ms 轮询间隔
                thread::sleep(Duration::from_millis(100));
            }
            
            println!("[x-win] 🛑 Window monitor stopped (normal exit)");
        }));
        
        // 如果线程 panic 了，输出错误信息
        if let Err(e) = result {
            println!("[x-win] 💥 PANIC in window monitor thread!");
            if let Some(s) = e.downcast_ref::<&str>() {
                println!("[x-win] 💥 Panic message: {}", s);
            } else if let Some(s) = e.downcast_ref::<String>() {
                println!("[x-win] 💥 Panic message: {}", s);
            } else {
                println!("[x-win] 💥 Panic with unknown payload");
            }
            // 标记监控已停止，以便可以重新启动
            WINDOW_MONITOR_RUNNING.store(false, Ordering::SeqCst);
        }
    });
    
    println!("[x-win] ✅ Window monitor started");
}

/// 停止窗口变化监控
fn stop_window_monitor() {
    WINDOW_MONITOR_RUNNING.store(false, Ordering::SeqCst);
}

pub fn run() {
    let migrations = vec![
        Migration {
            version: 1,
            description: "create table",
            sql: include_str!("../../prisma/migrations/20240131101926_/migration.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "add domain and history",
            sql: include_str!("../../prisma/migrations/20240419081000_/migration.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "add remark",
            sql: include_str!("../../prisma/migrations/20240811105024_/migration.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "add dimension",
            sql: include_str!("../../prisma/migrations/20241009131830_/migration.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 5,
            description: "add hidden column",
            sql: include_str!("../../prisma/migrations/20250105032822_/migration.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 6,
            description: "add title to activity",
            sql: include_str!("../../prisma/migrations/20250117000000_add_title_to_activity/migration.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 7,
            description: "add use_title to program",
            sql: include_str!("../../prisma/migrations/20250204000000_add_use_title_to_program/migration.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 8,
            description: "add show_title to program",
            sql: include_str!("../../prisma/migrations/20250205000000_add_show_title_to_program/migration.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 9,
            description: "add filter_rules to program",
            sql: include_str!("../../prisma/migrations/20250205100000_add_filter_rules_to_program/migration.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 10,
            description: "add original_title and url to activity",
            sql: include_str!("../../prisma/migrations/20250210000000_add_original_title_and_url_to_activity/migration.sql"),
            kind: MigrationKind::Up,
        },
    ];

    #[tauri::command]
    fn get_sys_locale() -> String {
        sys_locale::get_locale().unwrap_or_else(|| String::from("en-US"))
    }

    #[tauri::command]
    fn parse_changelog_from_text<'a>(text: &'a str) -> Result<Changelog<'a>> {
        Ok(parse_changelog::parse(text)?)
    }

    #[tauri::command]
    fn update_tray_menu(app: tauri::AppHandle, data: HashMap<String, String>) {
        if let Some(tray) = app.tray_by_id("tray") {
            let quit = data.get("quit").unwrap();
            let quit = MenuItem::with_id(&app, "quit", quit, true, None::<&str>).unwrap();
            let menu = Menu::with_items(&app, &[&quit]).unwrap();
            tray.set_menu(Some(menu)).unwrap();
        }
    }

    #[tauri::command]
    fn open_devtools(window: WebviewWindow) {
        window.open_devtools();
    }

    #[tauri::command]
    fn compress(target: PathBuf, dest: PathBuf) -> Result<()> {
        zip_create_from_directory(&dest, &target)?;
        Ok(())
    }

    #[tauri::command]
    fn decompress(target: PathBuf, dest: PathBuf) -> Result<()> {
        zip_extract(&target, &dest)?;
        Ok(())
    }

    #[tauri::command]
    fn enable_admin_autostart() -> Result<()> {
        let autostart_bin = get_autostart_bin();
        let path = current_exe()?;
        let status = SudoCommand::new(autostart_bin)
            .arg("enable")
            .arg(path)
            .show(false)
            .status()?;

        if status.success() {
            Ok(())
        } else {
            Err(anyhow!("autostart enable error").into())
        }
    }

    #[tauri::command]
    fn disable_admin_autostart() -> Result<()> {
        let autostart_bin = get_autostart_bin();
        let status = SudoCommand::new(autostart_bin)
            .arg("disable")
            .show(false)
            .status()?;

        if status.success() {
            Ok(())
        } else {
            Err(anyhow!("autostart disable error").into())
        }
    }

    #[tauri::command]
    fn is_enabled_admin_autostart() -> bool {
        autostart::is_enabled().unwrap_or(false)
    }

    /// 请求本地服务，不使用系统代理
    /// 用于请求 VSCode 扩展的本地 HTTP 服务器
    #[tauri::command]
    async fn fetch_local_service(url: String) -> Result<String> {
        let client = reqwest::Client::builder()
            .no_proxy() // 禁用系统代理
            .timeout(Duration::from_secs(2))
            .build()?;
        let res = client.get(&url).send().await?;
        let body = res.text().await?;
        Ok(body)
    }

    #[tauri::command]
    async fn restart_api_service(app_handle: AppHandle, server_port: u16) -> Result<()> {
        let old_server_port = *SERVER_PORT.lock().unwrap();
        let client = reqwest::Client::builder().build()?;
        let _ = client
            .post(format!("http://127.0.0.1:{}/api/stop", old_server_port))
            .send()
            .await;
        start_server(&app_handle, server_port);

        let client = reqwest::Client::builder().build()?;
        let res = client
            .get(format!("http://127.0.0.1:{}/api/ping", server_port))
            .timeout(Duration::from_secs(5))
            .send()
            .await?;
        res.error_for_status()?;
        Ok(())
    }

    #[tauri::command]
    async fn is_api_service_active() -> Result<bool> {
        let old_server_port = *SERVER_PORT.lock().unwrap();
        let res = reqwest::get(format!("http://127.0.0.1:{}/api/ping", old_server_port))
            .await?
            .status();
        Ok(res == StatusCode::OK)
    }

    #[tauri::command]
    fn open_with_detached(path: String, arg: String) -> Result<()> {
        Ok(open::with_detached(arg, path)?)
    }

    #[tauri::command]
    async fn get_active_status_calendar_map(
        app: tauri::AppHandle,
        start: i64,
        end: i64,
    ) -> Result<HashMap<String, DailyStatus>> {
        let db = get_db(&app).await;
        Ok(service::get_active_status_calendar_map(&db, start, end).await?)
    }

    #[tauri::command]
    fn read_obsidian(
        path: String,
        created_key: String,
        updated_key: String,
        start: i64,
        end: i64,
        group_id: Option<u32>,
    ) -> Result<Vec<ObsidianNote>> {
        obsidian::read(path, created_key, updated_key, start, end, group_id)
    }

    #[tauri::command]
    fn get_obsidian_group(path: String) -> Result<Vec<ObsidianGroup>> {
        obsidian::get_group(path)
    }

    #[tauri::command]
    fn search_obsidian(
        pattern: String,
        path: String,
        created_key: String,
        updated_key: String,
        start: Option<i64>,
        end: Option<i64>,
    ) -> Result<Vec<SearchItem>> {
        obsidian::search(pattern, path, created_key, updated_key, start, end)
    }

    #[tauri::command]
    fn is_admin() -> bool {
        is_root::is_root()
    }

    /// 启动窗口变化监控
    #[tauri::command]
    fn start_window_monitoring(app: tauri::AppHandle) {
        start_window_monitor(app);
    }

    /// 停止窗口变化监控
    #[tauri::command]
    fn stop_window_monitoring() {
        stop_window_monitor();
    }

    /// 获取当前活动窗口的信息（包括窗口标题）
    #[tauri::command]
    fn get_active_window() -> Result<Option<serde_json::Value>> {
        use x_win::get_active_window as xwin_get_active_window;
        
        match xwin_get_active_window() {
            Ok(window) => {
                let info = serde_json::json!({
                    "id": window.id,
                    "title": window.title,
                    "processId": window.info.process_id,
                    "path": window.info.path,
                    "name": window.info.name,
                    "execName": window.info.exec_name,
                    "position": {
                        "x": window.position.x,
                        "y": window.position.y,
                        "width": window.position.width,
                        "height": window.position.height,
                        "isFullScreen": window.position.is_full_screen
                    }
                });
                Ok(Some(info))
            }
            Err(e) => {
                log::warn!("Failed to get active window: {:?}", e);
                Ok(None)
            }
        }
    }

    /// 浏览器历史记录项
    #[derive(Clone, serde::Serialize)]
    struct BrowserHistoryItem {
        title: String,
        url: String,
        domain: String,
        #[serde(rename = "visitTime")]
        visit_time: i64,
        #[serde(rename = "visitTimeStr")]
        visit_time_str: String,
    }

    /// 直接读取浏览器历史文件，获取最近 N 条记录
    /// 用于实时匹配窗口标题
    #[tauri::command]
    fn get_recent_browser_history(browser: String, limit: i32) -> Result<Vec<BrowserHistoryItem>> {
        use std::fs;
        use std::process::Command;
        use rusqlite::Connection;
        use chrono::{Local, TimeZone};
        
        // 添加调用时间戳，确认每次都执行
        let call_time = Local::now().format("%H:%M:%S%.3f").to_string();
        log::info!("[Rust-Debug] ═══════════════════════════════════════");
        log::info!("[Rust-Debug] get_recent_browser_history called at {}", call_time);
        log::info!("[Rust-Debug] Browser: {}, Limit: {}", browser, limit);
        
        // 获取浏览器历史文件路径
        let local_app_data = std::env::var("LOCALAPPDATA").unwrap_or_default();
        log::info!("[Rust-Debug] LOCALAPPDATA: {}", local_app_data);
        
        let history_path = match browser.to_lowercase().as_str() {
            "chrome" => {
                PathBuf::from(&local_app_data).join("Google/Chrome/User Data/Default/History")
            }
            "edge" => {
                PathBuf::from(&local_app_data).join("Microsoft/Edge/User Data/Default/History")
            }
            _ => return Ok(vec![]),
        };
        
        log::info!("[Rust-Debug] History path: {:?}", history_path);
        log::info!("[Rust-Debug] History file exists: {}", history_path.exists());
        
        if !history_path.exists() {
            log::warn!("[Rust-Debug] ❌ Browser history file not found!");
            log::warn!("[Rust-Debug] Please check if {} uses Default profile", browser);
            return Ok(vec![]);
        }
        
        // 复制到临时文件（避免文件锁定）
        // 使用时间戳确保每次都是新文件
        let temp_dir = std::env::temp_dir();
        let timestamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis();
        let temp_db = temp_dir.join(format!("shiom_history_temp_{}_{}.db", std::process::id(), timestamp));
        
        // 先删除可能存在的旧临时文件
        let _ = fs::remove_file(&temp_db);
        let _ = fs::remove_file(format!("{}-wal", temp_db.display()));
        let _ = fs::remove_file(format!("{}-shm", temp_db.display()));
        
        // 获取源文件的修改时间和大小（用于调试）
        log::info!("Reading history from: {:?}", history_path);
        
        // 使用系统 copy 命令复制文件（绕过 Rust 文件系统缓存）
        // Windows: copy /Y "src" "dst"
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            
            let copy_result = Command::new("cmd")
                .args(["/C", "copy", "/Y", 
                    &history_path.to_string_lossy(), 
                    &temp_db.to_string_lossy()])
                .creation_flags(CREATE_NO_WINDOW)
                .output();
            
            match copy_result {
                Ok(output) => {
                    if output.status.success() {
                        log::info!("Copied history file using system copy command");
                    } else {
                        log::warn!("System copy failed: {:?}", String::from_utf8_lossy(&output.stderr));
                        // 回退到 Rust 复制
                        if let Err(e) = fs::copy(&history_path, &temp_db) {
                            log::warn!("Fallback copy also failed: {:?}", e);
                            return Ok(vec![]);
                        }
                    }
                }
                Err(e) => {
                    log::warn!("Failed to run copy command: {:?}", e);
                    // 回退到 Rust 复制
                    if let Err(e) = fs::copy(&history_path, &temp_db) {
                        log::warn!("Fallback copy also failed: {:?}", e);
                        return Ok(vec![]);
                    }
                }
            }
            
            // 复制 WAL 文件（如果存在）
            let wal_src = PathBuf::from(format!("{}-wal", history_path.display()));
            if wal_src.exists() {
                let wal_dst = PathBuf::from(format!("{}-wal", temp_db.display()));
                let _ = Command::new("cmd")
                    .args(["/C", "copy", "/Y", 
                        &wal_src.to_string_lossy(), 
                        &wal_dst.to_string_lossy()])
                    .creation_flags(CREATE_NO_WINDOW)
                    .output();
                log::info!("Copied WAL file");
            }
            
            // 复制 SHM 文件（如果存在）
            let shm_src = PathBuf::from(format!("{}-shm", history_path.display()));
            if shm_src.exists() {
                let shm_dst = PathBuf::from(format!("{}-shm", temp_db.display()));
                let _ = Command::new("cmd")
                    .args(["/C", "copy", "/Y", 
                        &shm_src.to_string_lossy(), 
                        &shm_dst.to_string_lossy()])
                    .creation_flags(CREATE_NO_WINDOW)
                    .output();
                log::info!("Copied SHM file");
            }
        }
        
        #[cfg(not(windows))]
        {
            if let Err(e) = fs::copy(&history_path, &temp_db) {
                log::warn!("Failed to copy history file: {:?}", e);
                return Ok(vec![]);
            }
            
            // 复制 WAL 文件（如果存在）
            let wal_src = PathBuf::from(format!("{}-wal", history_path.display()));
            if wal_src.exists() {
                let wal_dst = PathBuf::from(format!("{}-wal", temp_db.display()));
                let _ = fs::copy(&wal_src, &wal_dst);
                log::info!("Copied WAL file");
            }
            
            // 复制 SHM 文件（如果存在）
            let shm_src = PathBuf::from(format!("{}-shm", history_path.display()));
            if shm_src.exists() {
                let shm_dst = PathBuf::from(format!("{}-shm", temp_db.display()));
                let _ = fs::copy(&shm_src, &shm_dst);
                log::info!("Copied SHM file");
            }
        }
        
        // 读取数据库
        let mut results = vec![];
        
        match Connection::open(&temp_db) {
            Ok(conn) => {
                log::info!("[Rust-Debug] ✅ Opened temp database successfully");
                let query = format!(
                    "SELECT title, url, last_visit_time FROM urls ORDER BY last_visit_time DESC LIMIT {}",
                    limit
                );
                
                if let Ok(mut stmt) = conn.prepare(&query) {
                    let rows = stmt.query_map([], |row| {
                        let title: String = row.get(0).unwrap_or_default();
                        let url: String = row.get(1).unwrap_or_default();
                        let visit_time: i64 = row.get(2).unwrap_or(0);
                        Ok((title, url, visit_time))
                    });
                    
                    if let Ok(rows) = rows {
                        for row in rows.flatten() {
                            let (title, url, chrome_time) = row;
                            
                            // Chrome 时间戳转换（微秒，从 1601-01-01 开始）
                            let unix_timestamp = (chrome_time / 1_000_000) - 11644473600;
                            let visit_time_str = if let Some(dt) = Local.timestamp_opt(unix_timestamp, 0).single() {
                                dt.format("%H:%M:%S").to_string()
                            } else {
                                "N/A".to_string()
                            };
                            
                            // 从 URL 提取域名
                            let domain = url::Url::parse(&url)
                                .map(|u| u.host_str().unwrap_or("").to_string())
                                .unwrap_or_default();
                            
                            results.push(BrowserHistoryItem {
                                title,
                                url,
                                domain,
                                visit_time: unix_timestamp,
                                visit_time_str,
                            });
                        }
                    }
                }
                
                // 输出读取到的记录数和前几条记录
                log::info!("[Rust-Debug] 📊 Read {} history records", results.len());
                if !results.is_empty() {
                    log::info!("[Rust-Debug] Most recent records:");
                    for (i, item) in results.iter().take(3).enumerate() {
                        let short_title = if item.title.len() > 50 { 
                            format!("{}...", &item.title.chars().take(50).collect::<String>())
                        } else { 
                            item.title.clone() 
                        };
                        log::info!("[Rust-Debug]   {}. [{}] \"{}\"", i + 1, item.visit_time_str, short_title);
                        log::info!("[Rust-Debug]      Domain: {}", item.domain);
                    }
                }
            }
            Err(e) => {
                log::warn!("[Rust-Debug] ❌ Failed to open history database: {:?}", e);
            }
        }
        
        // 清理临时文件
        let _ = fs::remove_file(&temp_db);
        let _ = fs::remove_file(format!("{}-wal", temp_db.display()));
        let _ = fs::remove_file(format!("{}-shm", temp_db.display()));
        
        log::info!("[Rust-Debug] ═══════════════════════════════════════");
        
        Ok(results)
    }

    /// MATLAB 状态文件信息
    #[derive(Clone, serde::Serialize, serde::Deserialize)]
    struct MatlabStatus {
        #[serde(deserialize_with = "deserialize_timestamp")]
        timestamp: i64,
        pid: u32,
        pwd: String,
        file: String,
    }

    /// 自定义反序列化函数，支持整数和浮点数格式的 timestamp
    fn deserialize_timestamp<'de, D>(deserializer: D) -> std::result::Result<i64, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        use serde::Deserialize;
        
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum TimestampValue {
            Int(i64),
            Float(f64),
        }
        
        match TimestampValue::deserialize(deserializer)? {
            TimestampValue::Int(i) => Ok(i),
            TimestampValue::Float(f) => Ok(f as i64),
        }
    }

    /// 扫描 MATLAB 状态文件，返回所有活跃的 MATLAB 实例状态
    /// 超过 timeout_seconds 未更新的文件会被删除
    #[tauri::command]
    fn scan_matlab_status(timeout_seconds: i64) -> Result<Vec<MatlabStatus>> {
        use std::fs;
        use std::time::SystemTime;
        
        let app_data = std::env::var("APPDATA").unwrap_or_default();
        let status_dir = PathBuf::from(app_data).join("hanaTsuk1.shion.dev");
        
        if !status_dir.exists() {
            return Ok(vec![]);
        }
        
        let mut results = vec![];
        let now = SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;
        
        // 扫描所有 matlab-*.status 文件
        if let Ok(entries) = fs::read_dir(&status_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                    if name.starts_with("matlab-") && name.ends_with(".status") {
                        // 读取并解析 JSON
                        if let Ok(content) = fs::read_to_string(&path) {
                            if let Ok(status) = serde_json::from_str::<MatlabStatus>(&content) {
                                // 检查是否超时
                                if now - status.timestamp > timeout_seconds {
                                    // 超时，删除文件
                                    let _ = fs::remove_file(&path);
                                    log::info!("[MATLAB] Removed stale status file: {:?}", path);
                                } else {
                                    results.push(status);
                                }
                            }
                        }
                    }
                }
            }
        }
        
        Ok(results)
    }

    /// 根据 PID 获取单个 MATLAB 实例的状态
    #[tauri::command]
    fn get_matlab_status_by_pid(pid: u32) -> Result<Option<MatlabStatus>> {
        use std::fs;
        
        let app_data = std::env::var("APPDATA").unwrap_or_default();
        let status_file = PathBuf::from(app_data)
            .join("hanaTsuk1.shion.dev")
            .join(format!("matlab-{}.status", pid));
        
        if !status_file.exists() {
            return Ok(None);
        }
        
        let content = fs::read_to_string(&status_file)
            .map_err(|e| anyhow!("Failed to read MATLAB status file: {}", e))?;
        let status: MatlabStatus = serde_json::from_str(&content)
            .map_err(|e| anyhow!("Failed to parse MATLAB status JSON: {}", e))?;
        Ok(Some(status))
    }

    /// 获取 MATLAB 启动脚本内容（用于一键复制）
    #[tauri::command]
    fn get_matlab_startup_script() -> String {
        include_str!("../../docs/matlab-startup.m").to_string()
    }

    /// 清理浏览器历史记录和 Activity 中的 URL
    /// cutoff_time: 截止时间戳（毫秒），早于此时间的记录将被清理
    #[tauri::command]
    async fn cleanup_browser_history(app: tauri::AppHandle, cutoff_time: i64) -> Result<CleanupResult> {
        use sea_orm::{ConnectionTrait, Statement, DbBackend};
        
        let db = get_db(&app).await;
        
        // 1. 删除 history 表中早于 cutoff_time 的记录
        let history_result = db.execute(Statement::from_sql_and_values(
            DbBackend::Sqlite,
            "DELETE FROM history WHERE last_visited < ?",
            [cutoff_time.into()]
        )).await?;
        let history_deleted = history_result.rows_affected();
        
        // 2. 清除 activity 表中早于 cutoff_time 的 URL 和 originalTitle
        let activity_result = db.execute(Statement::from_sql_and_values(
            DbBackend::Sqlite,
            "UPDATE activity SET url = NULL, original_title = NULL WHERE start < ? AND (url IS NOT NULL OR original_title IS NOT NULL)",
            [cutoff_time.into()]
        )).await?;
        let urls_cleared = activity_result.rows_affected();
        
        Ok(CleanupResult {
            history_deleted,
            urls_cleared,
        })
    }

    #[derive(serde::Serialize)]
    struct CleanupResult {
        history_deleted: u64,
        urls_cleared: u64,
    }

    /// 修复数据库的 migration checksum
    /// 用于导入旧版本数据后，确保 checksum 与当前编译的 migration 匹配
    #[tauri::command]
    async fn fix_migration_checksums(app: tauri::AppHandle) -> Result<()> {
        use sha2::{Sha384, Digest};
        use sea_orm::{ConnectionTrait, Statement, DbBackend};
        
        let db = get_db(&app).await;
        
        let migrations_sql = vec![
            (1, include_str!("../../prisma/migrations/20240131101926_/migration.sql")),
            (2, include_str!("../../prisma/migrations/20240419081000_/migration.sql")),
            (3, include_str!("../../prisma/migrations/20240811105024_/migration.sql")),
            (4, include_str!("../../prisma/migrations/20241009131830_/migration.sql")),
            (5, include_str!("../../prisma/migrations/20250105032822_/migration.sql")),
        ];
        
        for (version, sql) in migrations_sql {
            let mut hasher = Sha384::new();
            hasher.update(sql.as_bytes());
            let checksum = hasher.finalize();
            let checksum_vec: Vec<u8> = checksum.to_vec();
            
            // 使用原始 SQL 更新 checksum
            db.execute(Statement::from_sql_and_values(
                DbBackend::Sqlite,
                "UPDATE _sqlx_migrations SET checksum = ? WHERE version = ?",
                vec![checksum_vec.into(), version.into()],
            )).await?;
        }
        
        Ok(())
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(
            tauri_plugin_shion_sql::init()
                .add_migrations("sqlite:data.db", migrations)
                .build(),
        )
        .plugin(tauri_plugin_shion_watcher::init())
        .plugin(tauri_plugin_shion_history::init())
        .plugin(
            tauri_plugin_log::Builder::new()
                .targets([
                    Target::new(TargetKind::Stdout),
                    Target::new(TargetKind::LogDir { file_name: None }),
                    Target::new(TargetKind::Webview),
                ])
                .timezone_strategy(TimezoneStrategy::UseLocal)
                // 过滤掉 sqlx 和 tracing 的详细日志
                .level(log::LevelFilter::Info)
                .level_for("sqlx", log::LevelFilter::Warn)
                .level_for("sqlx::query", log::LevelFilter::Warn)
                .level_for("tracing", log::LevelFilter::Warn)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            app.emit("single-instance", Payload { args: argv, cwd })
                .unwrap();
            let _ = show_window(app, "main");
        }))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(StateFlags::MAXIMIZED | StateFlags::POSITION | StateFlags::SIZE)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            update_tray_menu,
            open_devtools,
            get_sys_locale,
            compress,
            decompress,
            parse_changelog_from_text,
            enable_admin_autostart,
            disable_admin_autostart,
            is_enabled_admin_autostart,
            fetch_local_service,
            restart_api_service,
            is_api_service_active,
            open_with_detached,
            get_active_status_calendar_map,
            read_obsidian,
            get_obsidian_group,
            search_obsidian,
            is_admin,
            fix_migration_checksums,
            get_active_window,
            start_window_monitoring,
            stop_window_monitoring,
            get_recent_browser_history,
            scan_matlab_status,
            get_matlab_status_by_pid,
            get_matlab_startup_script,
            cleanup_browser_history
        ])
        .setup(|app| {
            let app_handle = app.app_handle();

            let store = app_handle.store("config.json")?;

            let launch_visible = if let Some(value) = store.get("launchVisible") {
                value.as_bool().unwrap_or(true)
            } else {
                true
            };

            let server_port = if let Some(value) = store.get("serverPort") {
                value.as_u64().unwrap_or(15785) as u16
            } else {
                15785
            };

            let title = if tauri::is_dev() {
                "shiom-dev"
            } else {
                "shiom"
            };

            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&quit])?;

            TrayIconBuilder::with_id("tray")
                .tooltip(title)
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&menu)
                .menu_on_left_click(false)
                .on_menu_event(move |app, event| match event.id().as_ref() {
                    "quit" => {
                        app.emit_to("main", "quit", ()).unwrap();
                    }
                    _ => (),
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        let _ = show_window(app, "main");
                    }
                })
                .build(app)?;

            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .visible(launch_visible)
                .center()
                .decorations(false)
                .fullscreen(false)
                .min_inner_size(1152.0, 648.0)
                .title(title)
                .build()?;

            window
                .restore_state(StateFlags::MAXIMIZED | StateFlags::POSITION | StateFlags::SIZE)?;

            #[cfg(debug_assertions)]
            window.open_devtools();

            start_server(&app_handle, server_port);

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
