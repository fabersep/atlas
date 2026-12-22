from typing import TypeAlias

Payload: TypeAlias = dict[str, str]

def load(path: str) -> Payload: ...
