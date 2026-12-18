import dswebhook as dsw
from dotenv import dotenv_values as env

TOKEN = env(".env")

dsw.init(TOKEN.get("TOKEN"), id="question")
try:
    dsw.send("I want to ask a question!", ids="question")
except Exception as e:
    print(f"Exception accured {e}")
    exit(1)
print("OK")

