use actix_web::{get, post, web, Responder};
use chrono::Utc;
use futures_util::TryFutureExt;
use serde::{Deserialize, Serialize};
use std::sync::RwLock;
use lazy_static::lazy_static;

use crate::{
    database::sql::{self, InsertRemark},
    get_db,
    server::{
        error::CustomError,
        token::{create_jwt, Claims},
        AppState, StopHandle,
    },
    success,
};

// VSCode 工作区信息缓存
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct VSCodeWorkspaceInfo {
    pub workspace: String,
    pub workspace_path: String,
    pub active_file: Option<String>,
    pub active_file_path: Option<String>,
    pub open_files: Vec<String>,
    pub timestamp: i64,  // 推送时间
}

lazy_static! {
    // 全局缓存当前焦点的 VSCode 工作区信息
    pub static ref VSCODE_FOCUS_CACHE: RwLock<Option<VSCodeWorkspaceInfo>> = RwLock::new(None);
}

#[derive(Deserialize, Serialize, Clone)]
struct AuthRequest {
    path: String,
}

#[post("/auth")]
pub async fn auth(
    request: web::Json<AuthRequest>,
    app_state: web::Data<AppState>,
) -> actix_web::Result<impl Responder> {
    let app_handle = app_state.app.lock().unwrap();
    let secret = app_state.secret.lock().unwrap();
    let db = get_db(&app_handle).await;
    let path = request.path.clone();
    let program = sql::select_program_by_path(&db, path)
        .await
        .map_err(|e| CustomError::Database {
            message: e.to_string(),
        })?
        .ok_or(CustomError::BadRequest {
            message: "this path cannot be authorized".to_string(),
        })?;
    let token = create_jwt(&secret, program.id);
    success!(token)
}

#[derive(Deserialize, Serialize)]
struct CreateRemarkRequest {
    title: String,
    desc: String,
    arg: Option<String>,
    time: Option<i64>,
}

#[post("/remark/create")]
pub async fn create_remark(
    request: web::Json<CreateRemarkRequest>,
    app_state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
) -> actix_web::Result<impl Responder> {
    let id = claims.sub;
    let remark = InsertRemark {
        title: request.title.clone(),
        desc: request.desc.clone(),
        arg: request.arg.clone().unwrap_or("".to_string()),
        program_id: id,
        time: request.time.unwrap_or(Utc::now().timestamp_millis()),
    };
    let app_handle = app_state.app.lock().unwrap();
    let db = get_db(&app_handle).await;
    sql::create_remark(&db, remark)
        .map_err(|e| CustomError::Database {
            message: e.to_string(),
        })
        .await?;
    success!()
}

#[post("/stop")]
pub async fn stop(stop_handle: web::Data<StopHandle>) -> actix_web::Result<impl Responder> {
    stop_handle.stop(false).await;
    success!()
}

#[get("/ping")]
pub async fn ping() -> actix_web::Result<impl Responder> {
    success!()
}

// VSCode 焦点推送请求
#[derive(Deserialize, Serialize)]
struct VSCodeFocusRequest {
    #[serde(rename = "type")]
    event_type: String,
    data: VSCodeFocusData,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct VSCodeFocusData {
    workspace: String,
    workspace_path: String,
    active_file: Option<String>,
    active_file_path: Option<String>,
    open_files: Vec<String>,
}

// 接收 VSCode 窗口焦点推送
#[post("/vscode/focus")]
pub async fn vscode_focus(
    request: web::Json<VSCodeFocusRequest>,
) -> actix_web::Result<impl Responder> {
    let data = &request.data;
    let info = VSCodeWorkspaceInfo {
        workspace: data.workspace.clone(),
        workspace_path: data.workspace_path.clone(),
        active_file: data.active_file.clone(),
        active_file_path: data.active_file_path.clone(),
        open_files: data.open_files.clone(),
        timestamp: Utc::now().timestamp_millis(),
    };
    
    // 更新缓存
    if let Ok(mut cache) = VSCODE_FOCUS_CACHE.write() {
        *cache = Some(info.clone());
    }
    
    log::debug!("[VSCode Focus] Received: workspace={}, path={}", data.workspace, data.workspace_path);
    
    success!()
}

// 获取当前 VSCode 焦点信息
#[get("/vscode/focus")]
pub async fn get_vscode_focus() -> actix_web::Result<impl Responder> {
    let cache = VSCODE_FOCUS_CACHE.read().map_err(|_| CustomError::BadRequest {
        message: "Failed to read cache".to_string(),
    })?;
    
    match cache.as_ref() {
        Some(info) => {
            let data = info.clone();
            Ok(web::Json(serde_json::json!({ "success": true, "data": data })))
        },
        None => {
            Ok(web::Json(serde_json::json!({ "success": true, "data": null })))
        }
    }
}
