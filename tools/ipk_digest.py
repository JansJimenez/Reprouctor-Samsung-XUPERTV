"""Print the sha256 of the packaged app.js inside an IPK.

The app's "integrity" service method hashes the installed js/app.js, and the
app compares it against version.json["builds"][version]. That value has to come
from the packaged (minified) file, not from the source tree.

Usage:
  python tools/ipk_digest.py dist/com.webosflux.xuptertv.fidelity_3.1.123_all.ipk
"""
import hashlib
import io
import sys
import tarfile


def packaged_app_js(path):
    data = open(path, "rb").read()
    index = 0
    while True:
        start = data.find(b"\x1f\x8b\x08", index)
        if start < 0:
            return None
        index = start + 1
        try:
            tar = tarfile.open(fileobj=io.BytesIO(data[start:]), mode="r:gz")
        except Exception:
            continue
        names = tar.getnames()
        for name in names:
            if name.endswith("/js/app.js") or name == "js/app.js":
                return name, tar.extractfile(name).read()


def main():
    if len(sys.argv) < 2:
        print("usage: ipk_digest.py <file.ipk>", file=sys.stderr)
        return 2
    found = packaged_app_js(sys.argv[1])
    if not found:
        print("app.js not found inside " + sys.argv[1], file=sys.stderr)
        return 1
    name, payload = found
    print("path:  " + name)
    print("bytes: " + str(len(payload)))
    print("sha256: " + hashlib.sha256(payload).hexdigest())
    return 0


if __name__ == "__main__":
    sys.exit(main())
