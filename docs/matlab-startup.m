% ============================================
% Shion MATLAB Tracker
% 添加到 Documents/MATLAB/startup.m 以启用工作追踪
% ============================================

% 检查是否已存在追踪器
existingTimer = timerfind('Tag', 'ShionTracker');
if ~isempty(existingTimer)
    stop(existingTimer);
    delete(existingTimer);
end

% 创建后台定时器，每5秒检查一次
shionTimer = timer('Period', 5, ...
    'ExecutionMode', 'fixedRate', ...
    'TimerFcn', @shionReportStatus, ...
    'ErrorFcn', @(~,~) [], ...
    'Tag', 'ShionTracker');
start(shionTimer);

% 注册清理函数（MATLAB 正常退出时调用）
shionCleanupObj = onCleanup(@shionCleanupOnExit);

disp('Shion MATLAB Tracker 已启动');

% ============================================
% 以下是回调函数定义
% ============================================

function shionReportStatus(~, ~)
    persistent lastPwd lastFile lastWrite
    
    try
        % 获取当前状态
        currentPwd = pwd;
        currentFile = '';
        try
            doc = matlab.desktop.editor.getActive;
            if ~isempty(doc)
                currentFile = doc.Filename;
            end
        catch
            % 编辑器 API 可能不可用
        end
        
        % 当前时间戳（秒，确保是整数）
        now_ts = int64(posixtime(datetime('now')));
        
        % 判断是否需要写入：
        % 1. pwd 变化
        % 2. 当前文件变化
        % 3. 超过 60 秒没写入（心跳）
        needWrite = ~strcmp(currentPwd, lastPwd) || ...
                    ~strcmp(currentFile, lastFile) || ...
                    isempty(lastWrite) || ...
                    (now_ts - lastWrite > 60);
        
        if needWrite
            lastPwd = currentPwd;
            lastFile = currentFile;
            lastWrite = now_ts;
            
            % 使用 PID 区分多个 MATLAB 实例
            pid = feature('getpid');
            statusDir = fullfile(getenv('APPDATA'), 'hanaTsuk1.shion.dev');
            
            % 确保目录存在
            if ~exist(statusDir, 'dir')
                mkdir(statusDir);
            end
            
            % 构建状态数据
            data = struct(...
                'timestamp', now_ts, ...
                'pid', pid, ...
                'pwd', currentPwd, ...
                'file', currentFile ...
            );
            
            % 写入临时文件再重命名（原子操作）
            filename = fullfile(statusDir, sprintf('matlab-%d.status', pid));
            tempFile = fullfile(statusDir, sprintf('matlab-%d.status.tmp', pid));
            
            fid = fopen(tempFile, 'w');
            if fid ~= -1
                fwrite(fid, jsonencode(data));
                fclose(fid);
                % 重命名（原子操作）
                movefile(tempFile, filename, 'f');
            end
        end
    catch
        % 静默失败，不影响用户正常使用
    end
end

function shionCleanupOnExit()
    % MATLAB 关闭时删除状态文件
    try
        pid = feature('getpid');
        statusDir = fullfile(getenv('APPDATA'), 'hanaTsuk1.shion.dev');
        filename = fullfile(statusDir, sprintf('matlab-%d.status', pid));
        if exist(filename, 'file')
            delete(filename);
        end
    catch
    end
end
