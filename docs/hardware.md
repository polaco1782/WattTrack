# Hardware and firmware

## What the original sources show

The remote-control firmware targets **NodeMCU v2 (`nodemcuv2`, ESP8266)** under Arduino and calls `PZEM004T(&Serial)` from `olehs/PZEM004T` 1.1.5. The code uses UART0 in its default mapping, with ESP RX on GPIO3 and TX on GPIO1, at 9600 baud. The optional original DHT22 uses GPIO5. The meter library uses 8N1, seven-byte request and response frames, a one-byte additive checksum, and a four-byte serial address. Its read requests start `B0` through `B3` and replies `A0` through `A3`. The [legacy Peacefair specification (archived manufacturer document)](https://github.com/im-0/pzem-004t-original-docs/blob/master/doc/pzem-004t/PZEM-004Tspecification.docx) and [the original library implementation](https://github.com/olehs/PZEM004T/blob/master/PZEM004T.cpp) document the protocol and units. The dot-separated serial address is a meter protocol identifier. MQTT uses decimal text for voltage in V, current in A, active power in W and the cumulative active energy counter in Wh. The original code publishes each reading about every 10 seconds with MQTT QoS 1 and retain set.

The source strongly indicates a **legacy, pre-Modbus PZEM-004T protocol, often called V1**. The PCB revision, physical connector order, CT model, current range and installed level conversion remain unconfirmed. The [Peacefair V3 manual](https://manuals.plus/m/9ff309597a59297c61968ec360c2c853aa36f1b8bb38934333ed8e04aa6ff04a) and the [manufacturer's PZEM-004T listing](https://peizheng.yidingyi.com.cn/products/484.html) document a later Modbus interface and describe the 10 A internal shunt and 100 A external CT options. Check both the board label and the protocol. A four-pin TTL header by itself cannot identify the revision. WattTrack's firmware implements the legacy protocol.

## Reference pin choices

| Build | Board | ESP RX | ESP TX | Debug |
| --- | --- | --- | --- | --- |
| `nodemcuv2` | NodeMCU v2 ESP8266 | GPIO14 (D5), software UART | GPIO12 (D6), software UART | UART0, 115200 |
| `esp32dev` | Classic ESP32 Dev Module with GPIO16/17 exposed | GPIO16, UART2 | GPIO17, UART2 | UART0, 115200 |

GPIO numbers on the ESP32 row apply to the classic `esp32dev` build. Check board pin routing and PSRAM reservations before connecting. The standalone ESP8266 build keeps its USB/programming serial available by using different pins from the original. It has no IR or remote-control functions. The examples compile without credentials and leave Wi-Fi and the meter disabled until you create the local header.

![Low-voltage UART schematic and mains-side concept](wiring.svg)

## Electrical interface and power

The diagram applies to the documented **legacy 5 V optocoupled TTL topology**. In the [original-board reverse engineering](https://github.com/TheHWcave/Peacefair-PZEM-004T-/blob/master/PZEM004T-orig.pdf), the meter's TX is an optotransistor output with a 1 kΩ pull-up to the interface's 5 V. The meter's RX sinks current from a 5 V optocoupler LED circuit. A simple check against the [TXU0202 data sheet](https://www.ti.com/lit/ds/symlink/txu0202.pdf) supports this reference circuit. The PZEM pull-up provides a high for B2 and the translator's B1Y actively drives the meter input high and sinks current when low. The two 1 kΩ paths have an upper bound of about 11.1 mA at 5.25 V and 5% resistor tolerance even before LED voltage drops. TI specifies a low output under a 12 mA sink test at a 4.5 V supply. The optocoupler's switching margin still needs confirmation on the exact board. The translator's A-side outputs are powered at 3.3 V. The selected configuration is an engineering check against the published circuit and data sheet. Electrical bench testing and confirmation against the actual module are pending.

- Connect the labels as shown, with TX on each device going to RX on the other via the translator. OE is active high and tied to VCCA in this continuously enabled example. Put a 100 nF bypass capacitor close to each translator supply. Use the package pinout in TI's data sheet.
- The documented topology uses a regulated low-voltage 5 V supply for its isolated serial circuitry. Its metering electronics are powered from the AC side. The ESP can use its board-approved isolated USB supply and its regulated 3.3 V rail can power VCCA. Share ground on the low-voltage side only. Observe the [ESP8266EX](https://documentation.espressif.com/0a-esp8266ex_datasheet_en.pdf) and [ESP32](https://documentation.espressif.com/esp32_datasheet_en.pdf) GPIO specifications. Keep 5 V away from ESP GPIOs.
- If the connector, supply, schematic or marking differs, obtain the supplier's actual pinout, voltage and signal specifications before choosing an interface. The circuit above assumes a known pull-up and an optocoupler current load. Direct 3.3 V drive, generic auto-direction translators and PCB resistor changes are outside this reference.

Have a qualified electrician install the meter and CT with the equipment de-energized, using the exact supplier instructions, protective enclosure and correctly rated matched CT. Confirm the CT output and burden requirements from its documentation. An energized current-output CT secondary must remain safely terminated. [Schneider Electric CT safety guidance](https://www.se.com/us/en/faqs/FA219147/)

## Compile and connect

1. Install [PlatformIO Core](https://docs.platformio.org/en/latest/core/installation/index.html) on your computer. From the repo root, run `pio run -d firmware -e nodemcuv2` or `pio run -d firmware -e esp32dev`. See [verification](verification.md) for the build tooling tested here.
2. Copy `firmware/include/config.example.h` to `firmware/include/local_config.h`. Edit the new file locally. Set the Wi-Fi SSID and password, broker's reachable LAN name or address, port and the MQTT writer credentials generated by [Linux setup](linux-setup.md). Match `PZEM_DEVICE_ID` to the device set up at the broker. Keep or adjust the example serial meter address using the device documentation. The firmware performs read commands only.
3. Verify the detected USB port and board before flashing. Rebuild with the local header, then use `pio run -d firmware -e nodemcuv2 -t upload --upload-port /dev/ttyUSB0` for the NodeMCU example. Substitute the verified environment and port. Read diagnostics with `pio device monitor -d firmware -b 115200 --port /dev/ttyUSB0`. The output identifies failed metrics or connection status without printing secrets.
4. Check current timestamps and changing meter readings in the local WattTrack overview. Meter requests with invalid readings are skipped. If the MQTT connection is down, the reference firmware resumes on reconnect with current readings. Use the [telemetry guide](telemetry.md) for units, DHT publishing and gaps.

For an exact record of the existing unit, privately confirm the ESP module markings, PZEM front/back label and PCB version, external CT label and output rating if present, supplier diagram, and any existing signal interface. Obtain labels or photos only when safe to do so. Redact serial numbers, background and location details before sharing.
