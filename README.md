# Wi-Fi Movement Demo

A local browser simulation that demonstrates how changing signal strengths can
suggest motion and a rough zone between two access points.

## Run

From the project directory, start a local static server:

```sh
python3 -m http.server 8000
```

Open [http://localhost:8000](http://localhost:8000) and select **Start
simulation**. Stop the server with `Ctrl+C`.

Run the signal-estimation tests with:

```sh
npm test
```

## Scope and privacy

The demo generates synthetic readings in the browser. It does not scan Wi-Fi,
connect to devices, transmit or save readings, or locate real people. Real
Wi-Fi sensing requires suitable dedicated equipment and the informed consent
of everyone involved; this demo is not a real-world tracking system.