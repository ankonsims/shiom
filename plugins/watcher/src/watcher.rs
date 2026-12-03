use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::Relaxed};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use chrono::prelude::*;
use crossbeam_channel::Receiver;
use crossbeam_channel::Sender;
use lazy_static::lazy_static;
use parking_lot::Mutex;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Runtime};

use crate::event;
use crate::timer::Timer;
#[cfg(target_os = "windows")]
use crate::windows;

lazy_static! {
    pub static ref WATCHER_EVENT_CHANNEL: Arc<Mutex<(Sender<WatcherEvent>, Receiver<WatcherEvent>)>> =
        Arc::new(Mutex::new(crossbeam_channel::unbounded()));
    pub static ref WATCHER_STATUS_CHANNEL: Arc<Mutex<(Sender<WatcherStatus>, Receiver<WatcherStatus>)>> =
        Arc::new(Mutex::new(crossbeam_channel::unbounded()));
    // 全局超时配置（秒），默认 300 秒（5分钟）
    pub static ref WATCHER_TIMEOUT_SECS: Arc<AtomicU64> = Arc::new(AtomicU64::new(300));
}

static EVENT_STATUS_CHANGED: &'static str = "plugin:shion-watcher://status-changed";

#[derive(Serialize, Clone)]
struct WindowStatus {
    path: String,
    active: bool,
    time: i64,
}

pub struct Watcher<R: Runtime> {
    app: AppHandle<R>,
    pool: Mutex<Vec<Program>>,
    running: AtomicBool,
}

struct Program {
    path: String,
    is_audio: bool,
    timer: Timer,
}

#[derive(Debug)]
pub struct WatcherEvent {
    pub path: String,
    pub is_audio: bool,
    pub active: bool,
}

pub struct WatcherStatus {
    pub running: bool,
}

/// 设置超时时间（秒）
pub fn set_timeout_secs(secs: u64) {
    WATCHER_TIMEOUT_SECS.store(secs, Relaxed);
    debug!("Watcher timeout set to {} seconds", secs);
}

/// 获取当前超时时间（秒）
pub fn get_timeout_secs() -> u64 {
    WATCHER_TIMEOUT_SECS.load(Relaxed)
}

impl<R: Runtime> Watcher<R> {
    pub fn new(app: AppHandle<R>) -> Arc<Self> {
        Arc::new(Self {
            app,
            pool: Mutex::new(vec![]),
            running: AtomicBool::new(false),
        })
    }

    pub fn run(self: &Arc<Self>) {
        thread::spawn(|| {
            #[cfg(target_os = "windows")]
            if let Err(err) = windows::App::start() {
                error!("windows watcher error: {}", err);
            }
        });
        thread::spawn(|| {
            if let Err(err) = event::run() {
                error!("rdev error: {:?}", err);
            }
        });

        let timer = Timer::new(Duration::from_secs(30), {
            let watcher = Arc::clone(&self);
            move || {
                debug!("------------watcher status--------------");
                let pool = watcher.pool.lock();
                for Program { path, is_audio, .. } in pool.iter() {
                    debug!("path: {}, is_audio: {}", path, is_audio);
                }
                debug!("----------------------------------------");
            }
        });
        timer.interval();

        let last_running = Arc::new(AtomicBool::new(false));
        let check_timer = Timer::new(Duration::from_secs(10), {
            let last_running = Arc::clone(&last_running);
            let watcher = Arc::clone(&self);
            move || {
                let running = watcher.running.load(Relaxed);
                if !last_running.load(Relaxed) && !running {
                    debug!("check timer resume");
                    watcher.resume();
                }
                last_running.store(running, Relaxed);
            }
        });
        check_timer.interval();

        loop {
            if let Ok(event) = WATCHER_EVENT_CHANNEL.lock().1.try_recv() {
                if !self.running.load(Relaxed) {
                    continue;
                }
                self.handle(event);
            }
            thread::sleep(Duration::from_millis(1000 / 60));
        }
    }

    fn handle(self: &Arc<Self>, event: WatcherEvent) {
        let mut pool = self.pool.lock();
        let index = pool.iter().position(|p| p.path == event.path);
        if !event.active {
            if let Some(index) = index {
                if !event.is_audio && !pool[index].is_audio {
                    drop(pool);
                    self.remove(index);
                } else {
                    let program = &mut pool[index];
                    if event.is_audio {
                        program.is_audio = false;
                    }
                    drop(pool);
                    self.reset_timer(index);
                }
            }
            return;
        }
        if let Some(index) = index {
            let program = &mut pool[index];
            if event.is_audio {
                program.is_audio = true;
            }
            drop(pool);
            self.reset_timer(index);
        } else {
            let mut list = vec![];
            for (i, _) in pool.iter().enumerate() {
                if !pool[i].is_audio {
                    list.push(i);
                }
            }
            drop(pool);
            list.reverse();
            for i in list {
                self.remove(i)
            }
            // 使用可配置的超时时间
            let timeout_secs = get_timeout_secs();
            let timer = Timer::new(Duration::from_secs(timeout_secs), {
                let watcher = Arc::clone(&self);
                let path = event.path.clone();
                move || {
                    let pool = watcher.pool.lock();
                    let index = pool.iter().position(|p| p.path == path);
                    if let Some(index) = index {
                        if !pool[index].is_audio {
                            drop(pool);
                            watcher.remove(index);
                        }
                    }
                }
            });
            timer.timeout();
            self.add(Program {
                path: event.path,
                is_audio: event.is_audio,
                timer,
            })
        }
    }

    fn remove(&self, index: usize) {
        let mut pool = self.pool.lock();
        let path = pool[index].path.clone();
        pool.remove(index);
        self.app
            .emit(
                EVENT_STATUS_CHANGED,
                WindowStatus {
                    path: path.clone(),
                    active: false,
                    time: Utc::now().timestamp_millis(),
                },
            )
            .unwrap();
        debug!("remove program: {}", path);
    }

    fn add(&self, program: Program) {
        let mut pool = self.pool.lock();
        let path = program.path.clone();
        pool.push(program);
        self.app
            .emit(
                EVENT_STATUS_CHANGED,
                WindowStatus {
                    path: path.clone(),
                    active: true,
                    time: Utc::now().timestamp_millis(),
                },
            )
            .unwrap();
        debug!("add program: {}", path);
    }

    fn reset_timer(&self, index: usize) {
        let pool = self.pool.lock();
        let program = &pool[index];
        program.timer.reset();
    }

    pub fn suspend(&self) {
        self.running.store(false, Relaxed);
        let mut pool = self.pool.lock();
        pool.clear();
        let _ = WATCHER_STATUS_CHANNEL
            .lock()
            .0
            .send(WatcherStatus { running: false });
        debug!("suspend");
    }

    pub fn resume(&self) {
        self.running.store(true, Relaxed);
        let _ = WATCHER_STATUS_CHANNEL
            .lock()
            .0
            .send(WatcherStatus { running: true });
        debug!("resume");
    }

    pub fn is_active(&self, path: String) -> bool {
        let pool = self.pool.lock();
        pool.iter().find(|p| p.path == path).is_some()
    }
}

mod tests {
    use super::*;

    // #[test]
    // fn test_watcher_run() {
    //     let watcher = Watcher::new();
    //     watcher.run()
    // }
}
