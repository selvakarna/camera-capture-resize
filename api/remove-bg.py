from http.server import BaseHTTPRequestHandler
import json
import base64
import io
from rembg import remove, new_session
from PIL import Image

# Load lightweight model once (cached across warm invocations)
session = new_session("u2netp")


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            content_length = int(self.headers['Content-Length'])
            post_data = self.rfile.read(content_length)
            data = json.loads(post_data)

            image_data = data.get('image')
            if not image_data:
                self._send_json(400, {"error": "No image provided"})
                return

            # Strip "data:image/png;base64," prefix if present
            if ',' in image_data:
                image_data = image_data.split(',')[1]

            img_bytes = base64.b64decode(image_data)
            input_image = Image.open(io.BytesIO(img_bytes)).convert("RGBA")

            # Remove background
            output_image = remove(input_image, session=session)

            buffer = io.BytesIO()
            output_image.save(buffer, format="PNG")
            result_base64 = base64.b64encode(buffer.getvalue()).decode('utf-8')

            self._send_json(200, {
                "image": f"data:image/png;base64,{result_base64}"
            })

        except Exception as e:
            self._send_json(500, {"error": str(e)})

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.end_headers()

    def _send_json(self, status, payload):
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Access-Control-Allow-Origin', '*')
        self.end_headers()
        self.wfile.write(json.dumps(payload).encode())
