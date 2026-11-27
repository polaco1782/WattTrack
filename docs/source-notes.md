# Source observations and reference scope

| Evidence class | What it establishes |
| --- | --- |
| Observed in the local firmware | The original code targets NodeMCU v2 ESP8266, reads PZEM legacy UART via `Serial`, publishes numeric MQTT fields in V, A, W and Wh with QoS 1/retain, and includes DHT22 data. |
| Observed in local dashboard code and configuration | The flow and supporting modules use MQTT, InfluxDB/Flux and a Node-RED dashboard. They include energy and per-metric history, monthly consumption, time-of-week views, cost and ANEEL flag logic, ambient telemetry and optional health notifications. Some extensive views use separate archive preprocessing. The live server's effective configuration remains unverified. |
| Inferred from the serial library and documentation | The original meter appears to speak the pre-Modbus PZEM-004T protocol. Its exact PCB revision, connector pin order, rated CT and physical level interface need confirmation. |
| Chosen for this reference | Standalone ESP8266 and ESP32 examples, a new MQTT namespace, core Node-RED nodes with a self-contained frontend, a fresh InfluxDB bucket and broker, conservative gap/reset handling, optional manually entered rates and in-dashboard alerts. |

The reference retains the dashboard's main views and adds a software-only, reproducible synthetic path. Monthly and weekly views query the new bucket directly. They use the installer's own measurements once installed, and the optional estimator reads local monthly settings. Ambient telemetry uses the same publisher contract as the meter. Existing deployment artifacts and household data remain outside the repository. Automatic tariff synchronization and external notification delivery are outside this implementation.

## Dependencies and source material

No third-party implementation source, library archive, vendor PDF, container image or firmware binary is stored here. PlatformIO resolves the pinned libraries at build time and Docker resolves the service images. The diagram is an original drawing based on the technical references in [hardware](hardware.md).

| Dependency | Version selected | Upstream license |
| --- | --- | --- |
| `olehs/PZEM004T` | 1.1.5 | [MIT](https://github.com/olehs/PZEM004T/blob/master/LICENSE) |
| ArduinoMqttClient | 0.1.8 | [LGPL-2.1-or-later](https://github.com/arduino-libraries/ArduinoMqttClient/blob/master/LICENSE.txt) |
| Arduino ESP8266 | via PlatformIO `espressif8266@4.2.1` | [ESP8266 core license notices](https://github.com/esp8266/Arduino/blob/master/LICENSE) |
| Arduino ESP32 | via PlatformIO `espressif32@6.13.0` | [ESP32 core license notices](https://github.com/espressif/arduino-esp32/blob/master/LICENSE.md) |
| Node-RED | 4.1.1 | [Apache-2.0](https://github.com/node-red/node-red/blob/master/LICENSE) |
| Eclipse Mosquitto | 2.0.22 | [EPL-2.0 or EDL-1.0](https://mosquitto.org/license/) |
| InfluxDB OSS | 2.10.1 | [MIT](https://github.com/influxdata/influxdb/blob/master/LICENSE) |
| MQTT.js (test tooling and Node-RED dependency) | 5.14.1 in the native test | [MIT](https://github.com/mqttjs/MQTT.js/blob/main/LICENSE.md) |
| Playwright (browser test) | 1.58.2 | [Apache-2.0](https://github.com/microsoft/playwright/blob/main/LICENSE) |

The original reference source here is prepared for private review. The owner can select a repository license before public distribution and review upstream obligations if distributing firmware binaries or other bundled dependencies.
