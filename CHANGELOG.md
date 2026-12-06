# Changelog

## Unreleased

### Added

- Added validated VISCA-IP framing and per-request response sequence handling.
- Added a bounded serial command queue with red/blue gain coalescing and priority for queued PTZ stop commands.
- Added camera status inquiries for VS-PTC-IP-relevant positions, focus, exposure, compensation, white balance, and gain after a shared PVW camera change.

### Fixed

- Routed camera ACK, completion, and error responses to the controller that issued the command.
- Applied the shared PVW camera ID to requests on every configured UDP port.
- Forwarded VISCA syntax errors to the originating controller instead of only logging them.
