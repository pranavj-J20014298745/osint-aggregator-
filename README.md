# User Scanner — Web OSINT

A black & burgundy web interface for the [user-scanner](https://github.com/kaifcodec/user-scanner) OSINT engine.
Run locally on Kali Linux. Input and output through the browser.

## Project Structure

```
osint-scanner/
├── app.py                 # Flask web backend (wraps user-scanner engine)
├── requirements.txt       # Python dependencies
├── README.md              # This file
├── static/
│   ├── css/style.css      # Black & burgundy stylesheet
│   └── js/app.js          # Frontend API + UI logic
└── templates/
    └── index.html         # Web UI
```

## Kali Linux Setup

### 1. Transfer the project to Kali

Copy the `osint-scanner/` folder to your Kali machine. Do NOT keep it in a VirtualBox shared folder (venv symlinks won't work there).

```bash
# On Kali
mkdir -p ~/tools
cp -r /path/to/osint-scanner ~/tools/osint-scanner
cd ~/tools/osint-scanner
```

### 2. Install system dependencies

```bash
sudo apt update
sudo apt install -y python3 python3-pip python3-venv python3-full
```

### 3. Create a virtual environment and install dependencies

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt
```

This installs Flask, Flask-CORS, and the `user-scanner` OSINT engine.

### 4. Run the web server

```bash
source .venv/bin/activate
python app.py
```

The server starts on `http://0.0.0.0:5000`.

Open your browser and navigate to:

```
http://localhost:5000
```

Or from another device on the same network:

```
http://<kali-ip>:5000
```

### 5. Using the scanner

1. Enter a **username** or **email address** in the target field.
2. Choose the scan mode: **Auto**, **Username**, or **Email**.
3. Toggle options (Loud modules, Show all, NSFW filter, Verbose, Cross-scan).
4. Click **Start Scan**.
5. Results render in the browser when matches are found — filter by Found / Errors / Skipped.
6. Click **Export JSON** or **Export CSV** to save the report.

## Disclaimer

This tool is provided strictly for **educational purposes**, **authorized security research**, and **defensive OSINT investigations**.  
Only scan targets you own or have explicit written permission to test. The authors assume no liability for misuse.

## Requirements

- Python 3.10+
- Kali Linux (or any Linux)
- `user-scanner` package (installed via requirements.txt)
