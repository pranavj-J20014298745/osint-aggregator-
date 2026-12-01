"""
User Scanner - Web Backend
A black & burgundy web interface for the user-scanner OSINT engine.
Runs locally on Kali Linux. Input and output through the web.
"""

import json
import threading
import uuid
from datetime import datetime

from flask import Flask, render_template, request, jsonify
from flask_cors import CORS

try:
    from user_scanner.core.orchestrator import (
        run_user_full, run_user_module, run_user_category,
    )
    from user_scanner.core.email_orchestrator import (
        run_email_full_batch, run_email_module_batch, run_email_category_batch,
    )
    from user_scanner.core.cross_scan import run_cross_scan, CrossScanConfig
    from user_scanner.core.helpers import (
        ScanConfig, find_module, load_categories, load_modules,
        is_valid_email, get_site_name, find_category,
    )
    from user_scanner.core.hudson import run_hudson_scan
    from user_scanner.core.result import Result, Status
    from user_scanner.core.formatter import into_csv
    USER_SCANNER_AVAILABLE = True
except ImportError as exc:
    USER_SCANNER_AVAILABLE = False
    _IMPORT_ERROR = str(exc)

app = Flask(__name__, static_folder="static", template_folder="templates")
CORS(app)

# In-memory scan registry: scan_id -> scan state
scans = {}
SCAN_TTL_SECONDS = 60 * 60 * 3  # 3 hours


def _csv_names(value):
    if not value:
        return ()
    raw = ",".join(value) if isinstance(value, list) else value
    return tuple(name.strip() for name in raw.split(",") if name.strip())


def _build_config(options):
    return ScanConfig(
        allow_loud=bool(options.get("allow_loud")),
        show_all=bool(options.get("show_all")),
        no_nsfw=bool(options.get("no_nsfw")),
        verbose=bool(options.get("verbose")),
        timeout=options.get("timeout"),
    )


def _run_scan(scan_id, target, scan_type, options):
    """Background worker that executes the user-scanner engine."""
    try:
        if not USER_SCANNER_AVAILABLE:
            raise RuntimeError(
                "user-scanner package is not installed. "
                "Install it with: pip install user-scanner\n"
                f"Original import error: {_IMPORT_ERROR}"
            )

        config = _build_config(options)
        is_email = scan_type == "email" or (
            scan_type == "auto" and is_valid_email(target)
        )

        results = []

        if options.get("hudson"):
            run_hudson_scan(target, is_email)
        elif options.get("module"):
            raw_modules = _csv_names(options.get("module"))
            validated = []
            for m in raw_modules:
                found = find_module(m.replace(".", "_"), is_email, options.get("no_nsfw", False))
                if found:
                    validated.extend(found)
            if not validated:
                raise ValueError(f"No valid {'email' if is_email else 'user'} modules found.")
            fn = run_email_module_batch if is_email else run_user_module
            for module in validated:
                results.extend(fn(module, target, config))
        elif options.get("category"):
            raw_cats = _csv_names(options.get("category"))
            categories_dict = load_categories(is_email, options.get("no_nsfw", False))
            cat_paths = []
            for c in raw_cats:
                path = categories_dict.get(c)
                if not path:
                    raise ValueError(
                        f"{'Email' if is_email else 'User'} category '{c}' not found."
                    )
                cat_paths.append(path)
            fn = run_email_category_batch if is_email else run_user_category
            for cat_path in cat_paths:
                results.extend(fn(cat_path, target, config))
        else:
            fn = run_email_full_batch if is_email else run_user_full
            results = fn(target, config)

        # Optional cross-scan pivot
        if options.get("cross_scan") and not options.get("hudson"):
            cross_config = CrossScanConfig(
                links=options.get("cross_links", "all"),
                emails=options.get("cross_emails", "verified"),
                sweep=int(options.get("cross_sweep", 0) or 0),
                depth=int(options.get("cross_depth", 1) or 1),
                modules=_csv_names(options.get("module")),
                categories=_csv_names(options.get("category")),
            )
            results.extend(
                run_cross_scan(results, config, cross_config)
            )

        serializable = [r.to_dict() for r in results]
        total_found = len([r for r in serializable if r.get("status") in ("Found", "Registered")])

        scans[scan_id] = {
            "status": "completed",
            "target": target,
            "scan_type": scan_type,
            "is_email": is_email,
            "results": serializable,
            "total": len(serializable),
            "found": total_found,
            "completed_at": datetime.now().isoformat(),
            "options": options,
        }
    except Exception as exc:  # noqa: BLE001
        scans[scan_id] = {
            "status": "error",
            "target": target,
            "scan_type": scan_type,
            "error": str(exc),
            "completed_at": datetime.now().isoformat(),
        }


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/health")
def health():
    return jsonify({
        "ok": True,
        "user_scanner_available": USER_SCANNER_AVAILABLE,
        "name": "user-scanner-web",
    })


@app.route("/api/scan", methods=["POST"])
def api_scan():
    if not request.is_json:
        return jsonify({"error": "JSON body required"}), 400

    data = request.get_json(silent=True) or {}
    target = (data.get("target") or "").strip()
    scan_type = data.get("scan_type", "auto")
    options = data.get("options", {})

    if not target:
        return jsonify({"error": "Target (username or email) is required"}), 400

    if scan_type == "email" and not is_valid_email(target):
        return jsonify({"error": "Invalid email format"}), 400

    scan_id = str(uuid.uuid4())
    scans[scan_id] = {
        "status": "running",
        "target": target,
        "scan_type": scan_type,
        "started_at": datetime.now().isoformat(),
    }

    thread = threading.Thread(
        target=_run_scan, args=(scan_id, target, scan_type, options), daemon=True
    )
    thread.start()

    return jsonify({"scan_id": scan_id, "status": "running"})


@app.route("/api/scan/<scan_id>/status", methods=["GET"])
def api_scan_status(scan_id):
    scan = scans.get(scan_id)
    if not scan:
        return jsonify({"error": "Scan not found"}), 404
    return jsonify({
        "scan_id": scan_id,
        "status": scan["status"],
        "target": scan.get("target"),
        "found": scan.get("found"),
        "total": scan.get("total"),
    })


@app.route("/api/scan/<scan_id>/results", methods=["GET"])
def api_scan_results(scan_id):
    scan = scans.get(scan_id)
    if not scan:
        return jsonify({"error": "Scan not found"}), 404
    if scan["status"] != "completed":
        return jsonify({"status": scan["status"]}), 202
    return jsonify(scan)


def _rebuild_results(results):
    """Reconstruct Result objects from serialized dicts for export formatters."""
    rebuilt = []
    for r in results:
        status_name = r.get("status", "Found")
        status_map = {
            "Found": Status.TAKEN,
            "Not Found": Status.AVAILABLE,
            "Registered": Status.TAKEN,
            "Not Registered": Status.AVAILABLE,
            "Error": Status.ERROR,
            "Skipped": Status.SKIPPED,
        }
        status = status_map.get(status_name, Status.TAKEN)
        obj = Result(
            status=status,
            reason=r.get("reason"),
            username=r.get("username"),
            site_name=r.get("site_name"),
            category=r.get("category"),
            url=r.get("url"),
            is_email=r.get("is_email", False),
        )
        if r.get("extra"):
            obj.extra = r["extra"]
        if r.get("media"):
            obj.media = r["media"]
        rebuilt.append(obj)
    return rebuilt


@app.route("/api/scan/<scan_id>/export/<fmt>", methods=["GET"])
def api_scan_export(scan_id, fmt):
    scan = scans.get(scan_id)
    if not scan:
        return jsonify({"error": "Scan not found"}), 404
    if scan["status"] != "completed":
        return jsonify({"error": "Scan not completed"}), 400

    results = scan.get("results", [])
    target = scan.get("target", "target")
    safe_name = "".join(ch for ch in target if ch.isalnum() or ch in ("-", "_", ".")).rstrip() or "scan"

    rebuilt = _rebuild_results(results)

    if fmt == "json":
        payload = json.dumps([r.to_dict() for r in rebuilt], indent=2, ensure_ascii=False)
        return app.response_class(
            payload, mimetype="application/json",
            headers={"Content-Disposition": f'attachment; filename="{safe_name}.json"'}
        )
    elif fmt == "csv":
        payload = into_csv(rebuilt)
        return app.response_class(
            payload, mimetype="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{safe_name}.csv"'}
        )
    return jsonify({"error": "Unsupported format"}), 400


@app.route("/api/modules", methods=["GET"])
def api_modules():
    """List available modules for the frontend."""
    is_email = request.args.get("email", "false").lower() == "true"
    categories = load_categories(is_email, no_nsfw=False)
    out = {}
    for cat_name, cat_path in categories.items():
        mods = load_modules(cat_path)
        out[cat_name] = [get_site_name(m) for m in mods]
    return jsonify(out)


def cleanup_old_scans():
    now = datetime.now()
    dead = [
        sid for sid, s in scans.items()
        if (now - datetime.fromisoformat(s.get("completed_at", s.get("started_at", now.isoformat())))).total_seconds() > SCAN_TTL_SECONDS
    ]
    for sid in dead:
        scans.pop(sid, None)


if __name__ == "__main__":
    cleanup_old_scans()
    app.run(host="0.0.0.0", port=5000, debug=True, threaded=True)
