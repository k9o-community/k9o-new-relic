# Illustrative: shows the shape of the call. Replace the placeholders for your project.

curl -X POST "$K9O_BASE_URL/@$K9O_PROJECT/functions/new-relic_flush_traces/invoke" \
  -H "Authorization: Bearer $K9O_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
  "payload": {
    "resourceSpans": [
      {
        "scopeSpans": []
      }
    ]
  }
}'
