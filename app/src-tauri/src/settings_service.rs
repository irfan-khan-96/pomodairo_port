//! Tauri commands for the settings window.

use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, State};

use crate::audio::SoundKind;
use crate::config::ConfigStore;
use crate::error::Result;
use crate::settings::{self, Settings, TimingSettings};
use crate::sync::engine::{self, Op};
use crate::task_service::TaskService;
use crate::timer_service::TimerService;
use crate::window_service::{AuxWindow, open_aux_window};

pub const CHANGED_EVENT: &str = "settings://changed";
pub const TAB_EVENT: &str = "settings://tab";
const SETTINGS_WINDOW: &str = "settings";
/// Set once this device's timing has been offered to paired devices.
const TIMING_SHARED_KEY: &str = "sync.timingShared";

pub struct SettingsService {
    config: ConfigStore,
    settings: Mutex<Settings>,
}

impl SettingsService {
    pub fn new(config: ConfigStore) -> Self {
        let settings = Settings::load(&config);
        Self {
            config,
            settings: Mutex::new(settings),
        }
    }

    pub fn current(&self) -> Settings {
        self.settings.lock().unwrap().clone()
    }
}

#[tauri::command]
pub fn settings_get(svc: State<'_, SettingsService>) -> Settings {
    svc.current()
}

#[tauri::command]
pub fn settings_save(
    app: AppHandle,
    svc: State<'_, SettingsService>,
    timer: State<'_, TimerService>,
    settings: Settings,
) -> Result<Settings> {
    let settings = settings.validated()?;
    let old_timing = svc.current().timing;
    store(&app, &svc, &timer, &settings)?;
    apply_launch_at_login(&app, settings.general.launch_at_login)?;
    if settings.timing != old_timing {
        share_timing(&app, &settings.timing)?;
    }
    Ok(settings)
}

/// Save, apply to the timer and tell every window.
fn store(
    app: &AppHandle,
    svc: &SettingsService,
    timer: &TimerService,
    settings: &Settings,
) -> Result<()> {
    settings.save(&svc.config)?;
    *svc.settings.lock().unwrap() = settings.clone();
    timer.apply_settings(settings);
    let _ = app.emit(CHANGED_EVENT, settings);
    Ok(())
}

/// Record a timing change so it reaches paired devices.
fn share_timing(app: &AppHandle, timing: &TimingSettings) -> Result<()> {
    let op = Op::SetTiming {
        timing: timing.clone(),
    };
    app.state::<TaskService>()
        .read(|c| engine::record(c, op, chrono::Utc::now()))?;
    crate::sync_service::changed(app);
    Ok(())
}

/// After syncing: take the newest shared timing if it differs from ours.
pub fn apply_synced_timing(app: &AppHandle) -> Result<()> {
    let Some(timing) = app.state::<TaskService>().read(engine::synced_timing)? else {
        return Ok(());
    };
    let svc = app.state::<SettingsService>();
    let mut settings = svc.current();
    if settings.timing == timing || !timing.is_valid() {
        return Ok(());
    }
    settings.timing = timing;
    store(app, &svc, &app.state::<TimerService>(), &settings)
}

/// Once, on the first start of a version that syncs timing: share this device's
/// timing if it was changed from the defaults, so a device where the user set
/// their timing wins over one still on the defaults.
pub fn share_timing_once(app: &AppHandle) -> Result<()> {
    let svc = app.state::<SettingsService>();
    if svc.config.get(TIMING_SHARED_KEY).is_some() {
        return Ok(());
    }
    let timing = svc.current().timing;
    let has_shared = app
        .state::<TaskService>()
        .read(engine::synced_timing)?
        .is_some();
    if timing != Settings::default().timing && !has_shared {
        share_timing(app, &timing)?;
    }
    svc.config.set_many(&[(TIMING_SHARED_KEY, "true".into())])
}

/// Register or unregister Pomodairo to start when the user signs in.
pub fn apply_launch_at_login(app: &AppHandle, enabled: bool) -> Result<()> {
    use tauri_plugin_autostart::ManagerExt;
    let launcher = app.autolaunch();
    // Skip the call when already in the requested state (it touches the registry).
    if launcher.is_enabled().unwrap_or(!enabled) == enabled {
        return Ok(());
    }
    let result = if enabled {
        launcher.enable()
    } else {
        launcher.disable()
    };
    result.map_err(|e| crate::error::Error::Invalid(format!("cannot change launch at login: {e}")))
}

/// Play a sound from the settings window. `file` is a custom sound, or `None` for the built-in one.
#[tauri::command]
pub fn sound_preview(
    timer: State<'_, TimerService>,
    kind: SoundKind,
    file: Option<String>,
    volume: u32,
) -> Result<()> {
    let file = file.map(|f| f.trim().to_string()).filter(|f| !f.is_empty());
    if let Some(path) = &file {
        settings::check_sound_file(path.as_ref())?;
    }
    timer
        .audio()
        .preview(kind, file.map(Into::into), volume.min(100) as f32 / 100.0);
    Ok(())
}

/// Open the settings window on `tab`, or focus it if already open.
///
/// Async on purpose: see `open_aux_window`.
#[tauri::command]
pub async fn open_settings_window(app: AppHandle, tab: Option<String>) -> Result<()> {
    let tab: String = tab
        .unwrap_or_else(|| "general".into())
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect();
    let (window, created) = open_aux_window(
        &app,
        AuxWindow {
            label: SETTINGS_WINDOW,
            route: format!("settings?tab={tab}"),
            title: "Pomodairo Settings",
            size: (440.0, 400.0),
            resizable: false,
            owned: true,
        },
    )?;
    if !created {
        let _ = window.emit(TAB_EVENT, &tab);
    }
    Ok(())
}
