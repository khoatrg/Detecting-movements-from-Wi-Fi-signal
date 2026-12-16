#include <math.h>
#include <stdbool.h>
#include <stdio.h>
#include <string.h>

#include "cJSON.h"
#include "esp_event.h"
#include "esp_http_client.h"
#include "esp_log.h"
#include "esp_netif.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "nvs_flash.h"

#define WIFI_SSID "CHANGE_ME"
#define WIFI_PASSWORD "CHANGE_ME"
#define CSI_ENDPOINT "http://192.168.1.10:3000/api/csi"
#define SENSOR_TOKEN ""
#define SENSOR_ID "Zone_A"
#define MAX_CSI_SUBCARRIERS 128

typedef struct {
  int8_t rssi;
  uint16_t count;
  uint16_t magnitudes[MAX_CSI_SUBCARRIERS];
} csi_sample_t;

static const char *TAG = "wifi-csi";
static QueueHandle_t sample_queue;
static bool csi_enabled;

static void csi_receive_callback(void *context, wifi_csi_info_t *info) {
  (void)context;
  if (info == NULL || info->buf == NULL || info->len < 4) {
    return;
  }

  csi_sample_t sample = {
      .rssi = info->rx_ctrl.rssi,
      .count = (uint16_t)(info->len / 2 < MAX_CSI_SUBCARRIERS
                              ? info->len / 2
                              : MAX_CSI_SUBCARRIERS),
  };
  for (uint16_t index = 0; index < sample.count; index++) {
    const int8_t real = (int8_t)info->buf[index * 2];
    const int8_t imaginary = (int8_t)info->buf[index * 2 + 1];
    sample.magnitudes[index] = (uint16_t)lroundf(
        sqrtf((float)real * real + (float)imaginary * imaginary));
  }
  xQueueSend(sample_queue, &sample, 0);
}

static void post_samples(void *context) {
  (void)context;
  csi_sample_t sample;
  for (;;) {
    if (xQueueReceive(sample_queue, &sample, pdMS_TO_TICKS(1000)) != pdTRUE) {
      continue;
    }
    csi_sample_t newest;
    while (xQueueReceive(sample_queue, &newest, 0) == pdTRUE) {
      sample = newest;
    }

    cJSON *root = cJSON_CreateObject();
    cJSON *magnitudes = cJSON_CreateArray();
    if (root == NULL || magnitudes == NULL) {
      cJSON_Delete(root);
      cJSON_Delete(magnitudes);
      continue;
    }
    cJSON_AddStringToObject(root, "sensorId", SENSOR_ID);
    cJSON_AddNumberToObject(root, "rssi", sample.rssi);
    for (uint16_t index = 0; index < sample.count; index++) {
      cJSON_AddItemToArray(magnitudes, cJSON_CreateNumber(sample.magnitudes[index]));
    }
    cJSON_AddItemToObject(root, "magnitudes", magnitudes);
    char *payload = cJSON_PrintUnformatted(root);
    cJSON_Delete(root);
    if (payload == NULL) {
      continue;
    }

    esp_http_client_config_t config = {
        .url = CSI_ENDPOINT,
        .timeout_ms = 2500,
    };
    esp_http_client_handle_t client = esp_http_client_init(&config);
    if (client != NULL) {
      esp_http_client_set_method(client, HTTP_METHOD_POST);
      esp_http_client_set_header(client, "Content-Type", "application/json");
      if (SENSOR_TOKEN[0] != '\0') {
        esp_http_client_set_header(client, "X-CSI-Token", SENSOR_TOKEN);
      }
      esp_http_client_set_post_field(client, payload, (int)strlen(payload));
      esp_err_t result = esp_http_client_perform(client);
      if (result != ESP_OK) {
        ESP_LOGW(TAG, "Could not send CSI sample: %s", esp_err_to_name(result));
      }
      esp_http_client_cleanup(client);
    }
    cJSON_free(payload);
    vTaskDelay(pdMS_TO_TICKS(1000));
  }
}

static void start_csi(void) {
  if (csi_enabled) {
    return;
  }
  wifi_csi_config_t config = {
      .lltf_en = true,
      .htltf_en = true,
      .stbc_htltf2_en = true,
      .ltf_merge_en = true,
      .channel_filter_en = false,
      .manu_scale = false,
      .shift = 0,
  };
  ESP_ERROR_CHECK(esp_wifi_set_csi_rx_cb(csi_receive_callback, NULL));
  ESP_ERROR_CHECK(esp_wifi_set_csi_config(&config));
  ESP_ERROR_CHECK(esp_wifi_set_csi(true));
  csi_enabled = true;
  ESP_LOGI(TAG, "CSI capture enabled; waiting for Wi-Fi frames");
}

static void wifi_event_handler(void *argument, esp_event_base_t event_base,
                               int32_t event_id, void *event_data) {
  (void)argument;
  (void)event_data;
  if (event_base == WIFI_EVENT && event_id == WIFI_EVENT_STA_DISCONNECTED) {
    esp_wifi_set_csi(false);
    csi_enabled = false;
    ESP_ERROR_CHECK(esp_wifi_connect());
  } else if (event_base == IP_EVENT && event_id == IP_EVENT_STA_GOT_IP) {
    start_csi();
  }
}

void app_main(void) {
  ESP_ERROR_CHECK(nvs_flash_init());
  ESP_ERROR_CHECK(esp_netif_init());
  ESP_ERROR_CHECK(esp_event_loop_create_default());
  esp_netif_create_default_wifi_sta();

  wifi_init_config_t wifi_init = WIFI_INIT_CONFIG_DEFAULT();
  ESP_ERROR_CHECK(esp_wifi_init(&wifi_init));
  ESP_ERROR_CHECK(esp_event_handler_register(WIFI_EVENT, ESP_EVENT_ANY_ID,
                                              wifi_event_handler, NULL));
  ESP_ERROR_CHECK(esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP,
                                              wifi_event_handler, NULL));

  sample_queue = xQueueCreate(32, sizeof(csi_sample_t));
  if (sample_queue == NULL) {
    ESP_LOGE(TAG, "Unable to allocate CSI queue");
    return;
  }
  xTaskCreate(post_samples, "post_csi_samples", 8192, NULL, 5, NULL);

  wifi_config_t wifi_config = {0};
  strlcpy((char *)wifi_config.sta.ssid, WIFI_SSID, sizeof(wifi_config.sta.ssid));
  strlcpy((char *)wifi_config.sta.password, WIFI_PASSWORD,
          sizeof(wifi_config.sta.password));
  ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_STA));
  ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_STA, &wifi_config));
  ESP_ERROR_CHECK(esp_wifi_start());
  ESP_ERROR_CHECK(esp_wifi_connect());
}
