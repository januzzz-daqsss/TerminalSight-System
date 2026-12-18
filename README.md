# TerminalSight

TerminalSight is a loading-bay monitoring system for the bus and UV Express bays
at Panabo City Bus Terminal. It runs on a single terminal PC: it watches the bay
cameras, detects which vehicle occupies each bay, reads the route sign, times each
stay, raises alerts for overstays and wrong-bay vehicles, and shows bay status on
public screens for passengers and drivers. All core features work offline over the
terminal's local network.

A separate hosted site (Vercel) gives read-only remote access to data recorded by
the terminal system.

- Hosted remote view: `https://terminal-sight-system.vercel.app`
- Repository: https://github.com/januzzz-daqsss/TerminalSight-System

## Features and modules

### Local terminal system (administrator)

| Module | What it does | Main code |
| --- | --- | --- |
| Vehicle detection | Detects buses and UV Express vans in the camera feeds. Three models are available: YOLOv8n, Faster R-CNN (ResNet-50 FPN) and SSD300-VGG16. Runs on CPU, AMD GPU (DirectML) or Intel GPU (OpenVINO), with crash recovery to CPU. | `backend/detection/` |
| Bay occupancy | A bay is occupied when the vehicle box covers at least 20% of the bay polygon (intersection area / bay area). Brief occlusions do not reset a stay. | `backend/detection/detector.py`, `backend/state/occupancy.py` |
| Route OCR | Reads the destination sign of the parked vehicle with RapidOCR (local, no internet). Uses repeated readings so the route stays stable. | `backend/ocr/`, `config/routes.json` |
| Loading timers | One shared timer per bay visit, used by every screen. | `backend/state/occupancy.py` |
| Overstay alerts | Maximum stay set per vehicle type (Bus, UV Express); default 15 minutes, range 1-120. | `backend/state/violations.py` |
| Wrong-bay alerts | Bays 1 and 10 are for UV Express, Bays 2-9 for buses. A wrong vehicle type is confirmed only after 10 seconds, 5 detection results and 80% agreement, never from a single frame. | `backend/state/violations.py` |
| Violation Logs | Lists recorded overstay and wrong-bay alerts with status (Active, Resolved, Interrupted). | `src/components/views/ViolationLogsView.tsx` |
| Notifications | In-app notifications for alerts and system health, with read/unread state. | `src/notifications/`, `backend/state/system_status.py` |
| Activity Logs | Append-only record of administrator and system actions. | `src/components/views/ActivityLogsView.tsx` |
| Dashboard and Camera Zones | Live bay states, camera feeds and bay polygon overlays. | `src/components/views/DashboardView.tsx`, `CameraZonesView.tsx` |
| Analytics, reports and CSV | Occupancy history, occupancy CSV export (administrator only) and analytics CSV/PDF export. CSV cells are escaped so spreadsheet formulas cannot run. | `src/components/views/AnalyticsView.tsx`, `/api/export/occupancy-csv` |
| Settings | Stay limits (saved in the database), detection model and device, and display preferences. | `src/components/views/SettingsView.tsx` |
| Password reset | Email one-time code (needs internet and SMTP settings), or offline reset on the terminal PC. | `backend/server.py`, `backend/reset_admin_password.py` |

### Public screens (no login)

- **Public View** (`/public-view`): bay status, routes and timers for passengers.
- **Signage** (`/signage`): bay status and timers for drivers.

Both use the server's shared timers and show a warning when data is stale.

### Hosted remote view (Vercel)

The hosted build (`npm run build:demo`) has no camera, backend or database. It
offers administrator sign-in through Supabase and an **Explore Demo** view.
Analytics, Violation Logs and the dashboard summary show a read-only snapshot of
data recorded by the terminal system, labeled "Recorded data from the terminal
system, snapshot taken <date>", with CSV downloads of occupancy logs and violation
alerts (same columns and formula escaping as the local export). The bay map,
timers and public screens on the hosted site remain fixed examples. Live camera
control, detection and account changes are only available on the terminal PC.

The snapshot (`src/hosted/hosted-snapshot.json`) is created on the terminal PC by
`scripts/export_hosted_snapshot.py`, which opens `terminalsight.db` read-only. It
contains occupancy visits, violation alerts, bay rules, stay limits and summary
figures only: no usernames, emails, phone numbers, passwords or activity logs.

## Technologies

- **Backend:** Python 3.14, Flask, Flask-CORS, SQLite, OpenCV, Shapely, NumPy
- **Detection:** Ultralytics YOLOv8, PyTorch/torchvision (Faster R-CNN, SSD),
  ONNX Runtime DirectML (AMD), OpenVINO (Intel)
- **OCR:** RapidOCR (ONNX models bundled, offline)
- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS, Recharts, lucide-react
- **Hosted view:** Vercel (static build), Supabase Auth (hosted sign-in only)

## System requirements

- Windows 10/11, 64-bit (the terminal PC and development machines use Windows)
- Python 3.14 (64-bit)
- Node.js 22.x and npm
- 8 GB RAM minimum; 16 GB recommended when running detection and OCR together
- Optional GPU: AMD (DirectML) or Intel Iris Xe (OpenVINO). CPU works but is slower.
- Camera feeds or recorded clips in `public/sample-CCTV/`
- Internet only for email password reset and the hosted site

## Installation

From the repository root (the folder with `app.py` and `package.json`):

```powershell
# 1. Python environment
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r requirements.txt

# Optional, Intel GPU only
.\.venv\Scripts\python.exe -m pip install -r requirements-intel.txt

# 2. Frontend packages
npm install
```

Do not install both `onnxruntime` and `onnxruntime-directml` in the same
environment. See [docs/laptop-setup.md](docs/laptop-setup.md) for details.

### Model weights and video clips

Large files are not stored in Git. Copy them into place before running detection:

- `trained_models/fasterrcnn_resnet50_fpn/best.pth`
- `trained_models/ssd300_vgg16/best.pth`
- `trained_models/*/AMD/best.onnx` (AMD/Intel GPU)
- Recorded clips in `public/sample-CCTV/`

## Configuration

### Database

No manual setup is needed. On first start, `init_db()` in `backend/server.py`
creates `terminalsight.db` with all tables and the default bay rules. Later
updates only add tables or columns, so existing records are kept.

### Environment variables

Copy the names from [.env.example](.env.example) and set your own values. Never
commit real values.

| Variable | Used by | Purpose |
| --- | --- | --- |
| `TERMINALSIGHT_SMTP_USER` | Local backend | Sender address for password-reset emails |
| `TERMINALSIGHT_SMTP_PASSWORD` | Local backend | Gmail App Password for that sender |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | Hosted build | Public Supabase project URL and publishable key |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | Vercel function | Same public values, for the authorization check |

Set the SMTP variables in the PowerShell session (or Windows user variables)
before starting the backend. Never put a secret or service-role key in a `VITE_*`
variable, because those values are included in browser JavaScript.

### Detection and cameras

Choose the model and device in **Settings**. Camera clips and bay polygons are
configured in `config/` (see [docs/camera-feeds.md](docs/camera-feeds.md) and
[docs/detection-models.md](docs/detection-models.md)).

## Running locally

Start the backend and frontend in two PowerShell terminals from the repository root.

```powershell
# Terminal 1: backend (Flask, port 5000)
.\.venv\Scripts\python.exe -B app.py
```

```powershell
# Terminal 2: frontend for development (Vite dev server)
npm run dev

# or, on the terminal PC and for demos: build once and serve on port 4173
npm run local
```

Open the address Vite prints. Use `.\.venv\Scripts\python.exe`, not `py` or
`python`: the global Python lacks DirectML and RapidOCR.

Offline administrator password reset on the terminal PC:

```powershell
.\.venv\Scripts\python.exe -B -m backend.reset_admin_password admin
```

### Hosted build

```powershell
# 1. Refresh the recorded-data snapshot from the local database (read-only)
.\.venv\Scripts\python.exe -B scripts\export_hosted_snapshot.py

# 2. Build the static hosted site into dist/
npm run build:demo
```

Commit the updated `src/hosted/hosted-snapshot.json` so the hosted site shows it.

Deployment steps are in [docs/vercel-deployment.md](docs/vercel-deployment.md);
hosted sign-in is described in [docs/hosted-authentication.md](docs/hosted-authentication.md).

## Tests

```powershell
.\.venv\Scripts\python.exe -B -m unittest discover -s tests -p "test_*.py" -v
node --experimental-strip-types --test tests/*.test.mjs
npm run build
npm run build:demo
```

## Technical justification

**Single-administrator design.** The terminal system has one administrator
account, managed on the terminal PC. There is no self-registration and no
administrator-created staff accounts. Passengers and drivers need no account:
they use the login-free Public View and Signage screens. This keeps the attack
surface small for a single-site terminal and matches how the terminal is staffed.

**Local-edge design.** Camera processing (detection, OCR, timers) must run on the
terminal PC next to the cameras: streaming video to the cloud would need constant
internet, add delay and cost, and expose footage. The terminal keeps working when
the internet is down. The hosted site is only for remote viewing: it shows data
recorded by the terminal system, not live feeds, and cannot change the terminal.

## Documentation

| Topic | File |
| --- | --- |
| Detection models and results | [docs/detection-models.md](docs/detection-models.md) |
| OCR and Public View | [docs/ocr-public-view.md](docs/ocr-public-view.md) |
| Occupancy CSV fields | [docs/occupancy-csv.md](docs/occupancy-csv.md) |
| Notifications | [docs/notifications.md](docs/notifications.md) |
| Intel GPU | [docs/intel-gpu.md](docs/intel-gpu.md) |
| Backend structure | [docs/backend-structure.md](docs/backend-structure.md) |
| Model training | [docs/colab-training.md](docs/colab-training.md) |

## Development team

<!-- Fill in names, roles and adviser. -->

- `Janus Daquio`: `Programmer`
- `Stephanie Fernandez`: `System Analyst`
- Adviser: `John Jefferson Dela Cruz, MIT`

Panabo City Bus Terminal capstone project, 2026.
