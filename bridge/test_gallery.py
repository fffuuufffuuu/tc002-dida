from http.client import HTTPConnection
import json
from pathlib import Path
import unittest

from gallery import API, HOST, GalleryUpload, serve


class GalleryTests(unittest.TestCase):
    def test_request_is_pending_until_the_device_confirms_that_selection(self):
        uploads = GalleryUpload()
        self.assertIsNone(uploads.submit([2]))
        uploads.observe({"revision": None, "ids": [0, 1, 2], "time": 1000}, 1000)
        older = uploads.submit([1])
        latest = uploads.submit([2, 0])
        self.assertEqual(uploads.submit([2, 0]), latest)
        uploads.observe({**older, "time": 1004}, 1004)
        self.assertEqual(uploads.snapshot()["pending"], latest)
        uploads.observe({**latest, "time": 1004}, 1021)
        self.assertIsNone(uploads.snapshot()["device"])
        self.assertEqual(uploads.snapshot()["pending"], latest)
        uploads.observe({**latest, "time": 1022}, 1022)
        self.assertEqual(uploads.snapshot(), {"device": latest, "pending": None})

    def test_local_page_and_same_origin_upload(self):
        uploads = GalleryUpload()
        root = Path(__file__).resolve().parents[1]
        server = serve(root, uploads, port=0)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        client = HTTPConnection(HOST, server.server_port, timeout=3)
        self.addCleanup(client.close)
        origin = f"http://{HOST}:{server.server_port}"

        def request(method, path, body=None, headers=None):
            client.request(method, path, body=body, headers=headers or {})
            response = client.getresponse()
            return response.status, response.read()

        code, body = request("GET", "/")
        self.assertEqual(code, 200)
        self.assertIn(b'gallery-controls', body)
        self.assertEqual(request("GET", "/gallery-examples.js")[0], 200)
        self.assertEqual(request("GET", "/bridge/gallery.py")[0], 404)
        headers = {"Content-Type": "application/json", "Origin": origin}
        self.assertEqual(request("POST", API, "[2]", {**headers, "Origin": "null"})[0], 403)
        self.assertEqual(request("POST", API, "[2]", {**headers, "Host": "other.test"})[0], 403)
        self.assertEqual(request("POST", API, "[2,2]", headers)[0], 400)
        self.assertEqual(request("POST", API, "[true]", headers)[0], 400)
        self.assertEqual(request("POST", API, "[2]", headers)[0], 409)

        uploads.observe({"revision": None, "ids": [0, 1, 2], "time": 1000}, 1000)
        code, body = request("POST", API, "[2]", headers)
        self.assertEqual(code, 202)
        upload = json.loads(body)
        self.assertEqual(json.loads(request("GET", API)[1])["pending"], upload)
        uploads.observe({**upload, "time": 1005}, 1005)
        self.assertEqual(json.loads(request("GET", API)[1]), {"device": upload, "pending": None})

        artwork = {"id": "a" * 32, "name": "测试像素画", "palette": ["000000", "9ec2bb"], "pixels": "1" * (46 * 16)}
        self.assertEqual(request("POST", API, json.dumps({"ids": [artwork["id"]]}), headers)[0], 400)
        code, body = request("POST", API, json.dumps({"ids": [0, artwork["id"]], "custom": [artwork]}), headers)
        self.assertEqual(code, 202)
        uploaded = json.loads(body)
        self.assertEqual(uploaded["custom"], [artwork])
        uploads.observe({**uploaded, "time": 1008}, 1008)
        self.assertEqual(json.loads(request("GET", API)[1]), {"device": uploaded, "pending": None})
