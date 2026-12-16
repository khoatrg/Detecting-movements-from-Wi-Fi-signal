# Wi-Fi CSI Movement Sensing

This is a hardware-backed local web application. ESP32 devices capture Wi-Fi
channel-state information (CSI), send measurements to the local Node service,
and the browser displays changes in CSI amplitude. The browser does not scan
Wi-Fi itself and the app does not generate pretend sensor readings.

## Requirements

- ESP32 development board supported by Espressif ESP-IDF 5.x CSI APIs.
- A 2.4 GHz Wi-Fi access point and a computer on the same local network.
- Espressif ESP-IDF 5.x installed and configured.
- Network traffic reaching the sensor. CSI is derived from received Wi-Fi
  frames; an idle network may not produce enough samples for useful estimates.

## Start the local service

From the project directory, create a token for the sensor and browser:

```sh
openssl rand -hex 24
```

Find the computer's local network IP address, then start the server with that
token (replace the example token):

```sh
HOST=0.0.0.0 PORT=3000 CSI_TOKEN=replace-with-your-token npm start
```

The server requires a token when listening beyond localhost. It keeps recent
measurements in memory only. Allow port 3000 only on a trusted local network.
Open `http://localhost:3000`, enter the same token under **Service token**, and
select **Start monitoring**.

## Flash an ESP32 CSI sensor

Edit `firmware/esp32-csi/main/main.c` and set:

- `WIFI_SSID` and `WIFI_PASSWORD` for your 2.4 GHz network.
- `CSI_ENDPOINT` to `http://<computer-local-ip>:3000/api/csi`.
- `SENSOR_TOKEN` to the same token used by the local service.
- `SENSOR_ID` to a short area label, such as `Zone_A`.

Build, flash, and view the serial log from the project directory:

```sh
idf.py -C firmware/esp32-csi set-target esp32
idf.py -C firmware/esp32-csi build
idf.py -C firmware/esp32-csi -p /dev/ttyUSB0 flash monitor
```

Use the serial device path appropriate for your computer. When the sensor
connects and receives Wi-Fi frames, it sends a CSI magnitude vector about once
per second. For a rough area estimate, flash another supported ESP32 with a
different `SENSOR_ID` and place sensors in separately calibrated areas.

## What the estimates mean

The service normalizes each CSI magnitude vector and compares consecutive
vectors. Sustained changes are shown as **signal change detected**; the
threshold is a simple heuristic, not a trained or validated people detector.
When at least two sensors report different activity levels, the UI may identify
the sensor area with the strongest changes. One sensor cannot provide a rough
area estimate. Multipath, furniture, hardware, placement, and network traffic
can all affect results; test and calibrate in the deployment space. This is
not precise localization and does not identify a person.

## Tests

Run the signal processing tests with:

```sh
npm test
```

## Privacy

Run only in spaces where everyone has given informed consent. The service binds
to localhost by default; exposing it to a LAN requires a token for both sensor
uploads and browser status requests. No measurements are written to disk.
