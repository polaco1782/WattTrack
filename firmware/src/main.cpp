#include <Arduino.h>
#include <ArduinoMqttClient.h>
#ifdef ESP8266
#include <ESP8266WiFi.h>
#else
#include <WiFi.h>
#endif
#include <PZEM004T.h>

#if __has_include("local_config.h")
#include "local_config.h"
#else
#include "config.example.h"
#endif

namespace {
constexpr uint32_t pollInterval = 10000;
constexpr uint32_t reconnectInterval = 5000;
constexpr char topicPrefix[] = "pzem/ref/" PZEM_DEVICE_ID "/";
const IPAddress meterAddress(PZEM_METER_ADDRESS);
WiFiClient transport;
MqttClient mqtt(transport);
PZEM004T *meter = nullptr;
uint32_t lastPoll = 0;
uint32_t lastAttempt = 0;

bool publish(const char *metric, float value, unsigned int precision) {
    if (!isfinite(value) || value < 0) {
        Serial.printf("PZEM read failed for %s\n", metric);
        return true;
    }
    const String topic = String(topicPrefix) + metric;
    const String payload(value, precision);
    return mqtt.beginMessage(topic, static_cast<unsigned long>(payload.length()), true, 1)
        && mqtt.print(payload) == payload.length() && mqtt.endMessage();
}
}  // namespace

void setup() {
    Serial.begin(115200);
    if (!*PZEM_WIFI_SSID || !*PZEM_MQTT_HOST || !*PZEM_MQTT_USERNAME || !*PZEM_MQTT_PASSWORD) {
        Serial.println("Set your local_config.h before enabling telemetry.");
        return;
    }
#ifdef ESP8266
    static PZEM004T pzem(PZEM_RX, PZEM_TX);
#else
    static PZEM004T pzem(&Serial2, PZEM_RX, PZEM_TX);
#endif
    meter = &pzem;
    meter->setReadTimeout(450);
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(PZEM_WIFI_SSID, PZEM_WIFI_PASSWORD);
    mqtt.setId("pzem-ref-" PZEM_DEVICE_ID);
    mqtt.setUsernamePassword(PZEM_MQTT_USERNAME, PZEM_MQTT_PASSWORD);
    mqtt.setConnectionTimeout(2000);
    lastAttempt = millis() - reconnectInterval;
    lastPoll = millis() - pollInterval;
}

void loop() {
    if (!meter || WiFi.status() != WL_CONNECTED) {
        delay(25);
        return;
    }
    const uint32_t now = millis();
    if (!mqtt.connected()) {
        if (now - lastAttempt >= reconnectInterval) {
            lastAttempt = now;
            if (!mqtt.connect(PZEM_MQTT_HOST, PZEM_MQTT_PORT)) {
                Serial.printf("MQTT connect failed (%d)\n", mqtt.connectError());
            }
        }
        delay(10);
        return;
    }
    mqtt.poll();
    if (now - lastPoll < pollInterval) {
        delay(10);
        return;
    }
    lastPoll = now;
    if (!publish("voltage", meter->voltage(meterAddress), 1)
        || !publish("current", meter->current(meterAddress), 2)
        || !publish("power", meter->power(meterAddress), 0)
        || !publish("energy", meter->energy(meterAddress), 0)) {
        Serial.println("MQTT publish failed");
        mqtt.stop();
    }
}
