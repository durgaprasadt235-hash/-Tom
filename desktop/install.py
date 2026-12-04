"""Install the built native companion and user-owned login jobs. No elevated privileges."""
from pathlib import Path
import plistlib, shutil, subprocess, os, socket
root = Path(__file__).resolve().parents[1]
source = root/'desktop/build/TOM Companion.app'
if not source.exists(): raise SystemExit('Run python3 desktop/build.py first.')
app = Path.home()/'Applications/TOM Companion.app'
app.parent.mkdir(exist_ok=True)
if app.exists():
    raise SystemExit(f'{app} already exists; preserve it before reinstalling.')
shutil.copytree(source, app)
logs = Path.home()/'Library/Logs/TOM'
logs.mkdir(parents=True, exist_ok=True)
agents = Path.home()/'Library/LaunchAgents'
agents.mkdir(parents=True, exist_ok=True)
node = shutil.which('node')
assert node
jobs = {
 'local.tom.workspace': {
  'ProgramArguments':[node, str(root/'scripts/start.cjs')],
  'WorkingDirectory':str(root/'workspace'),
  'EnvironmentVariables':{'PORT':'3197','PATH':str(Path.home()/'.local/bin')+':/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'},
  'RunAtLoad':True,'KeepAlive':True,
 },
 'local.tom.companion': {
  'ProgramArguments':[str(app/'Contents/MacOS/TOMCompanion')],
  'RunAtLoad':True,'KeepAlive':{'SuccessfulExit':False},
 }
}
for label, job in jobs.items():
    dest=agents/(label+'.plist')
    if dest.exists(): raise SystemExit(f'Refusing to replace existing login job {dest}')
    job.update(Label=label,ProcessType='Interactive' if label.endswith('companion') else 'Background',ThrottleInterval=10,StandardOutPath=str(logs/(label+'.log')),StandardErrorPath=str(logs/(label+'.error.log')))
    with dest.open('wb') as f: plistlib.dump(job,f)
    os.chmod(dest,0o600)
    subprocess.run(['plutil','-lint',str(dest)],check=True)
subprocess.run(['launchctl','bootstrap',f'gui/{os.getuid()}',str(agents/'local.tom.workspace.plist')],check=True)
print(f'Installed: {app}')
print('Backend is a managed background service. Companion login job is saved; launch the app for first-run setup.')
