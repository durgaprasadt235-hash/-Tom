from pathlib import Path
import plistlib, subprocess, shutil
root = Path(__file__).resolve().parents[1]
app = root / 'desktop/build/TOM Companion.app'
contents = app / 'Contents'
(contents / 'MacOS').mkdir(parents=True, exist_ok=True)
plist = {
 'CFBundleExecutable':'TOMCompanion','CFBundleIdentifier':'local.tom.companion',
 'CFBundleName':'TOM Companion','CFBundleDisplayName':'TOM Companion',
 'CFBundlePackageType':'APPL','CFBundleVersion':'1','CFBundleShortVersionString':'1.0',
 'LSMinimumSystemVersion':'14.0','LSUIElement':True,'NSHighResolutionCapable':True,
 'NSMicrophoneUsageDescription':'TOM listens for Hey Tom and your spoken questions while you work in other apps.',
 'NSSpeechRecognitionUsageDescription':'TOM recognises Hey Tom and your questions locally on your Mac.',
 'TOMBackendURL':'http://127.0.0.1:3197'
}
with (contents/'Info.plist').open('wb') as f: plistlib.dump(plist,f)
subprocess.run(['swiftc','-swift-version','5','-Onone','-framework','WebKit','-framework','AppKit','-framework','Speech','-framework','AVFoundation',str(root/'desktop/Companion.swift'),'-o',str(contents/'MacOS/TOMCompanion')],check=True)
subprocess.run(['codesign','--force','--sign','-','--identifier','local.tom.companion',str(app)],check=True)
subprocess.run([str(contents/'MacOS/TOMCompanion'),'--self-test'],check=True)
print(app)
