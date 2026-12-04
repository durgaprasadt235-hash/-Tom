import os
import getpass
import subprocess

from dotenv import load_dotenv
from tom.workspace_client import WorkspaceClient

load_dotenv()

saved_passphrase = os.getenv("TOM_PASSPHRASE")

recognizer = __import__('speech_recognition').Recognizer()
microphone = __import__('speech_recognition').Microphone(device_index=0)

print("Tom: Authentication required.")
subprocess.run(["say", "Authentication required. State your passphrase."])

with microphone as source:
    audio = recognizer.listen(source, timeout=10, phrase_time_limit=8)

try:
    entered_passphrase = recognizer.recognize_google(audio)
    print("Tom heard:", repr(entered_passphrase))
except __import__('speech_recognition').UnknownValueError:
    print("Tom: Access denied.")
    subprocess.run(["say", "Access denied."])
    raise SystemExit

spoken_passphrase = entered_passphrase.lowerspoken_passphrase = entered_passphrase.lowerspoken_place("at the rate", "@")
spoken_passphrase = spoken_passphrase.replace("at rate", "@")
spoken_passphrase = spoken_passphrase.replace(" at ", "@")
spoken_passphrase = spoken_passphrase.replace(" ", "")

if spoken_passphrase != saved_passphrase.strip().lower().replace(" ", ""):
    print("Tom: Access denied.")
    subprocess.run(["say", "Access denied."])
    raise SystemExit

print("Tom: Authentication confirmed. Welcome, Boss.")
subprocess.run(["say", "Authentication confirmed. Welcome, Boss."])

workspace = WorkspaceClient()

while True:
    print("Tom: Listening...")

    with microphone as source:
        audio = recognizer.listen(source, timeout=None, phrase_time_limit=10)

    try:
        user_input = recognizer.recognize_google(audio)
        print("Boss:", user_input)
    except __import__('speech_recognition').UnknownValueError:
        print("Tom: I didn't understand that.")
        continue

    command = user_input.lower().strip()

    shutdown_phrases = [
        "exit",
        "quit",
        "stop tom",
        "exit and stop",
        "shutdown tom",
        "shut down tom",
        "close tom",
    ]

    if any(phrase == command for phrase in shutdown_phrases):
        print("Tom: Goodbye, Boss.")
        subprocess.run(["say", "Goodbye, Boss."])
        break

    ws = workspace.ask(user_input)
    if ws.success and ws.text:
        response_text = ws.text
        print("Tom:", response_text)
        subprocess.run(["say", response_text])
    else:
        error_msg = ws.error or "Workspace server returned no response"
        print("Tom:", error_msg)
        subprocess.run(["say", error_msg])
