import dswebhook as dsw
import sys
from dotenv import dotenv_values as env

TOKEN = env(".env")

if not sys.argv[1:] or len(sys.argv) > 2:
	print("Usage python3 im_done.py message")
	sys.exit(0)

dsw.init(TOKEN.get("TOKEN"), id="opencode")
dsw.send(sys.argv[1], "opencode")
