# Changelog

## [Unreleased]

## [0.16.0] - 2026-12-04

First public release. Repository: https://github.com/ankonsims/shiom

### Added

- **Update check**: reads GitHub Releases and opens the download page when a new version exists; with "Check update" enabled, a launch-time check shows a status bar badge
- **About dialog**: Help > About opens the About dialog again (version, links to this repository and upstream Shion); the welcome page has its own entry

### Fixed

- The published source missed the database migrations and the MATLAB startup script, so it did not compile
- "Check for updates" always failed (the old feed belongs to upstream and is disabled)
- Removed a rule that labelled any "ABC-123 title" window as a video site
- Timeline: a past day showed as empty when nothing happened between 00:00 and 02:00
- Browser history auto-cleanup failed on startup because the config was not loaded yet
- Some program names contained garbage characters (e.g. Zotero)
- English UI: bar charts showed Chinese hour units and the summary read "//day"
- Welcome dialog now has an English version and points feedback to GitHub issues

### Security and privacy

- The local API listens on loopback only, so other devices on the network can no longer read the current VS Code workspace or stop the service
- The API secret is generated per installation on first run; building no longer needs a `.env` file
- No longer polls upstream shion.app announcements

## [0.15.8] - 2026-01-10

### Added

- **MATLAB Time Tracking**: New MATLAB working directory tracking feature
  - Enable MATLAB tracking in Settings - Plugin
  - Auto-read MATLAB status file to get current working directory
  - Support custom path display levels
  - One-click copy startup.m script
  - Smart title filtering: only records `.m` files, auto-filters Figure windows, variable names, progress bars, etc.

- **Browser Recording Settings**: New dedicated Browser settings tab
  - Option to record browser window titles
  - Option to record specific URLs
  - Browser history retention days setting (0 = keep forever)
  - Manual cleanup of expired browser history

- **Timeline URL Navigation**: Browser activity records support clicking to open original webpage
  - Works for both single and merged records
  - Hover shows "Click to open webpage" tooltip

- **Custom Combined Widget Enhancement**
  - New "Group by prefix" option to aggregate by `[SiteName]` prefix
  - Title bar shows today's duration statistics
  - Support simultaneous selection of window titles and site prefixes, both can be displayed together
  - Both heatmap and bar chart support prefix filtering

- **Window Selector Optimization**
  - Search filter support for quick window lookup
  - One-click clear selection
  - Selected items displayed as closable chips
  - Dropdown menu max height limit to avoid overly long lists

- **Database Schema Auto-upgrade**: Automatically add missing columns when importing old version data

### Improved

- Dark mode colors adjusted to softer dark gray (#212121) for better visual comfort
- Settings subheaders now bold for better visibility
- Browser and Plugin settings moved to separate tabs
- Removed "Browser History" entry from Preferences menu (integrated into Settings)
- Help - About now opens Welcome page
- Timeline auto-scrolls to first activity when filtering by program
- Monitor page filter dialog closes directly when no program selected

### Fixed

- Fixed Gemini showing as "Homepage", now correctly displays as `[Gemini]`
- Fixed announcement menu red dot not disappearing after click
- Fixed ChatGPT conversation title redirect error (e.g., `普惠数据 - 南海声速梯度海深查询` was incorrectly parsed)
- Fixed custom combined widget unable to display window titles and site prefixes simultaneously

## [0.15.2] - 2025-12-07

### Added

- **Title filter rules**: Configure BLOCK/REPLACE/TITLE rules per application
- **Browser title preprocessing**: Auto-format to `[Site]Title`, special handling for YouTube
- **Custom fonts**: Separate Chinese/English font settings for UI and all charts
- **Chart animation toggle**: Disable for better performance on low-end devices
- **Today's activity pie chart**: New overview widget showing daily usage breakdown
- **Module spacing customization**: Margin, padding, border-radius adjustable in settings
- **Dialog size presets**: S/M/L/XL with size memory
- **Minimum record duration**: Skip activities shorter than threshold (default 5s)

### Improved

- **Global Tooltip display**: Can cross module boundaries, quadrant positioning based on window center
- **Dialog height adaptation**: Auto scroll when overflow, close button always accessible
- **Heatmap optimization**: Square cells, evenly spaced months, auto-centering for CN/EN
- **Bar chart optimization**: Rounded corners, aligned date switcher, removed extra separators
- **Pie chart optimization**: 1×2 size, full legend names
- **Daily activity interaction**: Hover shows title list, click jumps to timeline, separators between apps
- **Timeblock interaction**: Hover shows titles, click to jump, respects show_title setting
- **Timeline navigation**: Click timeline button or back key to return to full timeline
- **Drag mode**: Long press to enter, click blank or ESC to exit
- **Settings restructure**: Settings promoted to top menu, Appearance/Refresh as separate categories
- **Timeblock performance**: Removed 168 IntersectionObservers, pre-computed data structure

### Fixed

- Fixed dialog close button not working
- Fixed Tooltip locked in module, jumping/drifting issues
- Fixed heatmap cells not square, exceeding boundaries
- Fixed bar chart Y-axis "0s" label cut off
- Fixed new widget not refreshing on add
- Fixed today's activity pie chart showing blank

## [0.15.1] - 2025-12-05

### Major Updates

- **Window Title Level Time Tracking**: Upgraded from "application-level" to "window/project-level" tracking
  - VSCode can distinguish different workspaces (projects)
  - Obsidian can distinguish different notes and vaults
  - Other applications can also record specific window content
  - Timeline display format: `Visual Studio Code - shion-dev` instead of just `Visual Studio Code`

- **x-win Window Monitoring Engine**: Introduced high-performance window monitoring
  - 100ms polling to detect window changes
  - Event-driven architecture: window title change = Activity switch
  - Smart parsing of window title formats for various applications

- **Database Model Upgrade**
  - Activity table adds `title` field to directly record window title
  - Program table adds `use_title` (whether to record title) and `show_title` (whether to display title) fields
  - Simplified data structure, no longer relies on Remark table for title association

### New Features

- **Application Title Settings**: In Data Collection - Monitor page, each application can be configured independently
  - Whether to record title: controls whether to track specific window titles
  - Whether to display title: controls whether to show title details on timeline

- **Smart Title Parsing**
  - VSCode: Auto-extracts workspace name from `file - workspace - Visual Studio Code` format
  - Obsidian: Auto-extracts note and vault name from `note - vault - Obsidian` format
  - Automatically removes unsaved markers (●) and other interference characters

### Bug Fixes

- Fixed extra "working" characters in Obsidian titles
- Fixed white screen and crash bugs in Data Collection - Monitor page
- Fixed overlapping records or only recording last window when switching multiple windows of same application
- Fixed duplicate names displaying on heatmap

### Data Compatibility

- Fully backward compatible with data from v0.14.x and earlier versions
- Old data automatically adapts to new fields (title defaults to empty, use_title/show_title default to true)

## [0.14.3] - 2025-12-03

### New Features

- **VSCode Coding Tracking**: New VSCode extension `Shion Tracker`
  - Automatically records each file save and create operation
  - Displays specific project name and file path on timeline
  - Supports viewing VSCode coding activity in heatmap
  - Click records to open corresponding file in VSCode

- **VSCode Real-time Workspace Monitoring**: When VSCode window is active
  - Automatically queries VSCode extension for current workspace name
  - Records currently editing file
  - Auto-detects workspace/file changes every 30 seconds
  - Tracks coding activity without manual saving

- **VSCode Heatmap Markers**: Visual Studio Code heatmap now supports file markers
  - New "Show file markers" option (consistent with Obsidian)
  - New "Show marker details" option, shows specific filename on hover

### Technical Improvements

- **Third-party Application API**: Enhanced HTTP API for external applications to send activity records
  - `/api/auth` - Application authentication
  - `/api/remark/create` - Create activity record

- **VSCode Extension Local Server**: Extension starts local HTTP server (port 15786)
  - `/workspace` - Get current workspace info
  - `/health` - Health check
  - Supports Shion actively querying workspace status

## [0.14.2] - 2025-12-01

### New Features

- **Widget Color Customization**: Combined program heatmap and active status calendar now support custom colors
- **Complete Translations**: Fixed missing Chinese translations for settings, reports, extensions, and other interfaces

### UI Improvements

- **Dark Mode Upgrade**: Adopted GitHub-style dark theme
  - Background color adjusted to deeper #0d1117
  - Surface color adjusted to #161b22
  - Improved text contrast and readability
  - Scrollbar styles adapted for dark mode

## [0.14.1] - 2025-12-01

### New Features

- **Combined Program Heatmap**: New chart type that combines activity data from multiple programs into a single heatmap
- **Refresh on Focus**: Automatically refresh page data when window gains focus
- **Auto Refresh Interval**: Support setting automatic page data refresh interval (in minutes)

### Feature Improvements

- **Smart Timeblock Merging**: Support setting merge interval to automatically merge timeblock segments of the same type within the specified time gap
- **Timeblock Overlap Handling**: Automatically merge overlapping timeblocks of the same program in the same column, avoiding display clutter
- **Timeblock Parallel Limit**: Support setting maximum parallel display count for timeblocks, optimizing visual presentation

### Architecture Upgrades

- **Database Framework**: Migrated from Prisma ORM to SQLx/Sea-ORM
  - Improved query performance, closer to native SQL
  - Lower memory footprint, smoother application
  - Faster startup, no need to load additional engine
  - Smaller installation package size
  - Compile-time type checking, fewer runtime errors

- **Tauri 2.0 Upgrade**
  - Fine-grained permission control, enhanced security
  - New plugin system, more stable features
  - Optimized IPC communication, faster UI response
  - Better multi-window management support

### Data Compatibility

- Fully backward compatible with data from v0.13.5 and later versions
- Unified `data.db` database file format
- Simplified data import/export workflow

## [0.13.5] - 2025-02-15

### Added

- Cancel browser synchronization

### Changed

- Minimum time scale of the y-axis of the chart widget

## [0.13.4] - 2025-01-10

### Added

- Added `time block`

## [0.13.3] - 2025-01-05

### Added

- Ability to hide `Plan` and `Label`

### Changed

- Heatmap color range

## [0.13.2] - 2024-12-24

### Added

- `View`-`Report`, you can export summary reports

### Changed

- Monitoring will not end events immediately when audio stops

### Fixed

- Fix the problem that monitoring is always closed

## [0.13.1] - 2024-10-28

### Added

- Announcement
- When filtering the `Monitor` page, the administrator's identity is displayed
- `Help` is added to the `Status Bar`

### Changed

- Update settings
- Optimize tutorials

## [0.13.0] - 2024-10-21

### Added

- Data collection `Dimension`
- Overview chart adds data category `Dimension`
- Add new chart `single category heatmap`

### Changed

- Modify overview chart display
- Add `Dimension` tag to label and monitoring page
- Optimize timepicker component

### Fixed

- After `direct input` on label page, page is not refreshed

## [0.12.4] - 2024-09-22

### Added

- Dark mode
- Window size and position will be saved
- New version release will be displayed in the status bar

### Changed

- Remove window size limit
- `Active Calendar` removes width limit and will change with width

### Removed

- `Moment` related pages have been removed

## [0.12.3] - 2024-09-12

### Added

- Add support for Arc browser
- Add multiple formats and jump functions to `Timeline` search

### Changed

- `Overview` daily active chart floating distinction highlighted area

## [0.12.2] - 2024-08-31

### Added

- Add [obsidian](https://shion.app/guide/obsidian) to `Extensions`
- Add `obsidian notes` to `Timeline`

### Changed

- Changes in `Extensions` structure require resetting ⚠️
- Optimize the data acquisition speed of `Overview` chart 🚀
- Optimize the language display of the startup interface

## [0.12.1] - 2024-08-31 [YANKED]

## [0.12.0] - 2024-08-18

### Added

- Add hex input to the color picker component
- Add [third-party application integration](https://shion.app/guide/api)
- Add `Extension` built-in [Dandanplay Service](https://shion.app/guide/extension)

### Changed

- `Moment` **Rewrite**, provide export to markdown function ⚠️
- Change database transaction implementation
- Adjust `Timeline` display and behavior
- Adjust pull history display

## [0.11.23] - 2024-08-05

### Changed

- Removed default administrator autostart, added setting for selection (unless necessary, administrator autostart is not recommended)

### Fixed

- Minimize the window, click the tray and the window will not be displayed

## [0.11.22] - 2024-07-30

### Added

- Added `Announcement` column, `Pre-view` and `Xiaohongshu`
- Now you can view all logs in the app

### Changed

- Upgrade vue, tauri dependencies
- Modify `import and export`, `about` dialog style

## [0.11.21] - 2024-07-21

### Fixed

- Manual timer not cleared after expiration

## [0.11.20] - 2024-07-21

### Fixed

- Manual timer not initialized affects application hooks

## [0.11.19] - 2024-07-21

### Changed

- Refactored manual timer
- Modified `Data category` item of `Overview` to create display component (incompatible with previous one, modification requires reselection)
- Adjusted `Timeline` to misalign the same time point
- Added seconds option to the time selection component

## [0.11.18] - 2024-07-12

### Added

- Scheduled pulling of historical records
- Scheduled export of data backup and its settings

### Changed

- `Settings` style
- Time related component styles

## [0.11.17] - 2024-07-06

### Changed

- `Overview` chart style

### Fixed

- `Daily Activity Chart` vertical time arrangement

## [0.11.16] - 2024-07-05

### Fixed

- The tooltip position after dragging the chart in `Overview`
- Pulling browser history, some users will get an error when deleting temporary files

## [0.11.15] - 2024-06-30

### Added

- Add steam release channel, and [free serial number](https://github.com/shion-app/shion/discussions/37)

### Fixed

- Changelog link jumps in the app

## [0.11.14] - 2024-06-30

### Fixed

- Memory explosion caused by layout💣

## [0.11.13] - 2024-06-30 [YANKED]

## [0.11.12] - 2024-06-27

### Changed

- Add autostart delay

### Fixed

- `Overview` active status calendar with diary cannot switch date

## [0.11.11] - 2024-06-25

### Added

- Processing of `Settings` startup after migration

### Fixed

- `Timeline` link cannot be clicked

## [0.11.10] - 2024-06-24

### Changed

- Autostart settings

### Fixed

- Tauri tray is not created

## [0.11.9] - 2024-06-22

### Fixed

- `Overview` refresh chart not update

## [0.11.8] - 2024-06-21

### Changed

- Modify layout implementation
- Style adjustment, layout operation optimization

### Fixed

- `Overview` chart does not update status when modifying configuration (https://github.com/shion-app/shion/issues/31)

## [0.11.7] - 2024-06-19

### Changed

- The program is changed to run as an administrator by default
- Startup method

### Fixed

- Duplicate paths exist when filtering with `automatic monitoring`
- Cannot get the program window running as an administrator when filtering with `automatic monitoring`

## [0.11.6] - 2024-06-19 [YANKED]

## [0.11.5] - 2024-06-08

### Added

- Add options that provide webisite icon for `Timeline` in `Setting`
- Add directly input data in `Manual timing`
- Add image and video preview window in `Moment`
- Add drag and drop upload in `Moment`

### Changed

- Modify `Setting` style
- Modify `Manual timing` menu after expanding `Timeline` data group

## [0.11.4] - 2024-05-31

### Added

- Add icons to `Automatic monitoring` and `Browser History` in the timeline
- Add option to decide whether to show the window at startup in `Setting`

### Fixed

- Table does not exist when pulling browser history (https://github.com/shion-app/shion/issues/19)

## [0.11.3] - 2024-05-30

### Added

- Add verification and migration to import and export
- In `View`-`Setting`-`Behavior`, add a whitelist for automatic monitoring to automatically add programs
- Add a shortcut key `ctrl+f` to search
- Add time property for each item in search dialog
- Add a quick show and hide browser history button to the timeline
- When switching `Data Grouping` and `Browser History`, the timeline automatically slides to the most recent time

### Changed

- Replace the solution of using PowerShell to get the program running in the foreground

## [0.11.2] - 2024-05-25

### Changed

- Update cli, the installation program automatically adds a specific folder after selecting the path (https://github.com/shion-app/shion/issues/13)

## [0.11.1] - 2024-05-24

### Fixed

- Powershell executes an error when there are Chinese comments present (https://github.com/shion-app/shion/issues/12)

## [0.11.0] - 2024-05-21

### Added

- Overview page recent activity pie chart
- Overview page vertical arrangement for charts
- Monitor page can modify the program path
- Importing and exporting data
- Changelog
