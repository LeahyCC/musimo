"""The refusal the music bot's own code raises, with the HTTP status a route answers with.

It sits apart so the song picking, the engine and the Ollama client can each raise or catch it
without importing one another.
"""


class BotError(Exception):
    def __init__(self, detail: str, status: int = 502):
        self.detail = detail
        self.status = status
