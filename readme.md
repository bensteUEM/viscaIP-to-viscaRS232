# VISCA-IP to RS-232 bridge

This Node.js service forwards VISCA camera commands from UDP-based controllers to Marshall CV620-BK4 cameras connected through a serial adapter. It is intended for setups where a VS-PTC-IP controller and Companion send commands to the bridge, including Companion switching the selected camera from an ATEM preview source.

The bridge preserves each controller request's VISCA-IP sequence number when replying. Command replies go to the controller that sent the command. Matching in-flight inquiries can share one serial request and receive a reply using each controller's own sequence number.

## Requirements and startup

1. Install Node.js `22.23.5` or newer (use the latest patch of a supported LTS release).
2. In the project directory, run `yarn install`.
3. Check `config.json` and update the serial device path if needed.
4. Start the bridge with `node index.js`.

Run the automated tests with `npm test`.

Use `SIGINT` or `SIGTERM` to stop the process cleanly; the bridge closes its UDP sockets, serial port, timers, and log stream before exiting.

## Configuration

The bridge reads `config.json`. Current defaults are:

| Setting          | Default        | Description                                           |
| ---------------- | -------------- | ----------------------------------------------------- |
| `port_udp`       | `52381`        | First UDP port to listen on.                          |
| `port_udp_count` | `2`            | Number of consecutive UDP ports to open.              |
| `port_serial`    | `/dev/ttyUSB0` | Serial adapter device path.                           |
| `baudRate`       | `9600`         | Serial baud rate. If omitted, the bridge uses `9600`. |
| `log_file`       | Not set        | Optional log-file path. The file is cleared at startup. |

To keep structured logs on disk, set `log_file` in `config.json`:

```json
{
	"log_file": "visca-bridge.log"
}
```

Relative paths are resolved from the process working directory. Console logging remains active, and all matching `LOG_LEVEL` entries are also written to the file.

On Linux, use `dmesg \| grep tty` to help identify the serial device.

### Baud-rate choice

The default remains `9600` to avoid changing a working camera and adapter setup. A higher rate shortens the time spent transmitting each VISCA frame and may help when many commands are queued. It does not shorten camera processing time, so the improvement may be small for these short messages. The camera, adapter, and bridge must all use the same supported rate; a mismatch can prevent communication. Keep `9600` unless you can configure and test every device at the higher rate.

## Camera ID routing

Without a Companion PVW override, the bridge offsets each command's VISCA camera ID by the UDP port number:

- The first configured port (`52381` by default) adds no offset.
- The next port (`52382` by default) adds one to the requested camera ID.
- The resulting ID must remain in the VISCA range `81`–`87`; otherwise, the command is rejected.

This port-based mapping lets separate UDP ports address separate cameras. A Companion PVW change instead selects one shared camera for commands received on every configured UDP port.

## Companion PVW camera selection

Configure Companion's UDP module to send the following VISCA-IP device-setting packet to one of the bridge's configured UDP ports. Replace `XX` with the target camera ID `01`–`07`:

```text
Hex bytes:       01 20 00 06 00 00 00 00 80 01 00 04 XX FF
Companion bytes: %01%20%00%06%00%00%00%00%80%01%00%04%XX%FF
```

For example, to select camera 4, replace `XX` with `04`:

```text
01 20 00 06 00 00 00 00 80 01 00 04 04 FF
```

This selection is held in memory and resets when the bridge restarts. On a selection change, the bridge queries the camera for the state exposed by the VS-PTC-IP controls: pan/tilt and zoom positions, focus mode and position, exposure mode, shutter, iris, gain, brightness, exposure compensation, backlight compensation, white-balance mode, and red/blue gain. Successful results are cached until another VISCA command invalidates the cache. Camera errors for unsupported inquiries are logged and are not cached.

These inquiries cover the camera values corresponding to the VS-PTC-IP's documented direct controls. Pan/tilt and zoom speed controls are sent as movement-command parameters; they are not persistent camera state with a standard VISCA inquiry. The bridge therefore cannot read the controller's current speed-knob values back from the camera. Controller-local values, such as a selected preset display, are not camera inquiries either.

The CV620-BK4's support for each inquiry depends on its firmware. Unsupported inquiries that return a VISCA error are logged and skipped; a query that receives no response pauses the serial queue under the timeout behavior below.

The bridge does not send unsolicited state replies. Cached status is returned when a controller makes the corresponding inquiry. This avoids sending a VISCA-IP reply without a matching controller request and sequence number.

## Serial command queue

Only one new serial request is written at a time because camera replies do not carry the controller's VISCA-IP sequence number. The queue sends the next request after a command ACK, command error, or inquiry reply; a command's completion can arrive later and is matched using its VISCA socket number. Up to 64 requests can wait in the queue:

- Repeated queued absolute red- or blue-gain settings for the same camera are coalesced to the newest value.
- A queued pan/tilt or zoom stop is prioritized over, and cancels, queued movement commands for that camera. An already active serial transaction is not interrupted.
- A full queue returns a VISCA buffer-full error. Commands replaced by a newer gain setting or stop receive a VISCA cancellation error.
- If an active transaction receives no response within two seconds, the queue pauses so a late reply cannot be mistaken for a later command. A late reply resumes processing; if none arrives, check the serial connection and camera IDs, then restart the bridge.

## Response behavior

- Command ACK, completion, and error replies are sent to the controller that issued the command.
- Identical in-flight inquiries can share a serial inquiry; each requester receives a response with its own VISCA-IP sequence number.
- After a camera switch, status refresh replies are cached for later matching inquiries; they are not pushed to controllers unsolicited.
- Replies from serial cameras are normalized to VISCA camera ID `1` for the IP controller.

## Hardware notes

The original project setup used a DSD TECH SH-U10 USB-to-serial adapter and a Marshall CV-620-Cable07 camera cable. Adapter and camera compatibility depends on the specific wiring and serial settings in your installation. See Marshall's [VS-PTC-IP feature list](https://marshall-usa.com/discontinued/Accessories/VS-PTC-IP.php) and [CV620-IP product information](https://marshall-usa.com/discontinued/cameras/CV620-IP.php).

## Code layout

- `index.js` starts the bridge.
- `lib/bridge.js` handles UDP, serial setup, camera-ID translation, and connects the queue and response router.
- `lib/visca-ip.js` parses and builds VISCA-IP packets, including their sequence numbers.
- `lib/serial-command-queue.js` serializes and prioritizes camera transactions.
- `lib/serial-response-router.js` correlates camera replies with controller requests.
- `lib/camera-state.js` builds the post-switch status inquiries and caches their results.

The project is based on the original [udp-to-serial project](https://github.com/josephdadams/udp-to-serial).
