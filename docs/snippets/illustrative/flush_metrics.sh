# Illustrative: shows the shape of the call. Replace the placeholders for your project.

curl -X POST "$K9O_BASE_URL/@$K9O_PROJECT/functions/new-relic_flush_metrics/invoke" \
  -H "Authorization: Bearer $K9O_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "payload": {
    "metrics": [
      {
        "name": "<metric-name>",
        "type": "gauge",
        "value": 1
      }
    ],
    "common": {
      "attributes": {
        "service": "<service-name>"
      }
    }
  }
}'
