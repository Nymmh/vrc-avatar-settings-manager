# Version 1.3.0 - 2026-12-24

## Changes

- OSCQuery now early starts

## Additions

- Added an OSC Ports section in the Settings to change the Send and Receive ports
- - Comes with a Test Connection and Reset buttons
- Added an Open OSC Settings button on the waiting screen when OSC has trouble connecting
- OSC will now automatically try network adapters and ports if it fails to connect

## Fixes

- Settings button is now always visible
- Fixed OSC failing to connect on computers with multiple network adaptors

# Version 1.2.4 - 2026-12-18

## Changes

- Update checks now start independently of OSC startup
- Background update check failures now log quietly

## Additions

- Added an Update section in Settings with status
- Added Check for Updates button
- Added Install Update button

## Fixes

- Updates now require the pre-update backup to pass before installing
- Fixed update listener and pending check during shutdown

# Version 1.2.3 - 2026-12-18

## Fixes

- Fixed updater sometimes closing without opening the installer

# Version 1.2.2 - 2026-12-18

## Changes

- Trying to open ASM a second time will now bring the existing window to focus
- ASM will now check that it can write to its data and export locations at start up

## Additions

- If startup fails, it will now explain what step failed and offers a restart
- Will now save a startup log in its logs folder
- Added diagnostic logging for OSC

## Fixes

- Closing during startup now cancels pending work and closes the database
- Fixed avatar and OSC port detection when VRC log reads return only part of the requested data
- Fixed OSC failing to get packets from VRC on some startups
- Another attempt at fixing VRCFury parameter applying
- Adjusted some path resolution

# Version 1.2.1 - 2026-12-04

## Fixes

- Fixed saved configs restoring the wrong parameter after VRCFury renumbering (By [NexRushVr](https://github.com/NexRushVr))

# Version 1.2.0 - 2026-11-27

## Changes

- App updates now use a dedicated feed
- Loading avatar data now waits for OSC before loading
- OSC will now retry on different ports if it fails
- Replaced `oscquery` with a local version
- IPC bindings are now shared

## Additions

- Added OSC connection notifications and help instructions on the waiting screen
- Added a skip button when waiting for VRChat in case it dose not detect it automatically

## Fixes

- Fixed missing first OSC response when VRC was already running
- Fixed some actions incorrectly reporting success after failing
- Avatar share code wont save invalid data
- Missing parameters now render as empty instead of zero
- Fixed database updates and saves sometimes leaving partial changes on fail
- Fixed database race conditions
- Fixed database version compatibility
- Will now early buffer avatar and parameter updates while checking if VRC is running
- OSC will now restart on the same port if it crashes
- Some fixes for loading and saving with share codes
- Fixed saved toggles not restoring after VRCFury changed prefixes
- Fixed the app reporting that VRC closed when the windows process failed or timed out

# Version 1.1.4 - 2026-09-25

## Fixes

- Apply errors wont throw anymore, they will now skip

# Version 1.1.3 - 2026-09-25

## Fixes

- Should hopefully fix parameter collision

# Version 1.1.2 - 2026-09-25

## Changes

- Changed OSC memory management so should use less now and manage itself better

## Fixes

- Fixes avatar polling
- Fixed a bug where removed parameters still trying to match

# Version 1.1.1 - 2026-09-17

## Fixes

- Fixed bug with avatar swapping sometimes not being picked up
- Fixed bug with normalized parameter names

# Version 1.1.0 - 2026-04-16

## Changes

- Moved Import All and Export All from the footer to the Settings window.
- Moved All Data buttons into tabs to reduce confusion and improve organization.

## Additions

- Added Config Buffer:
- - Helps apply saved configurations if your avatar struggles to apply them.
- - Can be enabled in the Settings window.
- Added Low Performance Mode:
- - Disables UI animations to improve performance.
- - Restarting ASM after enabling is recommended, but not required.
- ASM can now automatically detect when VRChat is running:
- - Automatically retrieves your avatar ID.
- Added a Refresh button to the "Not Found" window.
- Added `VRCAvatarSettingsManagerBackup` folder in Documents:
- - Will be used for backups and expanded functionality in the future.

## Fixes

- Lighting settings are now preserved when applying saved configurations:
- - Brightness will no longer reset to 0.
- - Unsaved values (Avatar Parameters) will no longer reset to 0.
- Converted Apply Config into a promise:
- - Improves reliability and predictability.
- Fixed an issue where duplicate requests were received in certain scenarios.
- ASM storage is now seeded with your avatar’s parameters on load and refresh.
- Normalized parameter names and optimized hot paths:
- - Improved matching, lookups, and exclusions for better reliability.
- - Reduced overhead in frequently used operations for faster performance.
- Improved the apply-config pipeline:
- - Safer execution.
- - Unmatched parameters are now set to 0.

---

# Version 1: 2026 - 02 - 19

Public release
