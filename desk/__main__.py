"""python -m desk update    download new prices, advance the paper account, rebuild the page
python -m desk serve     the same, then show the dashboard at http://localhost:8000
"""

import sys
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from . import data, export
from .config import ROOT


def update():
    data.fetch()
    export.build(data.candles(data.hourly()))


def serve(port=8000):
    update()

    def keep_going():
        while True:
            time.sleep(3600)
            try:
                update()
            except Exception as e:          # a failed download must not stop the page
                print("update failed, trying again in an hour:", e)

    threading.Thread(target=keep_going, daemon=True).start()
    print(f"http://localhost:{port}")
    handler = partial(SimpleHTTPRequestHandler, directory=str(ROOT / "web"))
    ThreadingHTTPServer(("127.0.0.1", port), handler).serve_forever()


commands = {"update": update, "serve": serve}
if len(sys.argv) != 2 or sys.argv[1] not in commands:
    sys.exit(__doc__)
commands[sys.argv[1]]()
