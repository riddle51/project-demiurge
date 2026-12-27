"""Single-use read-only grant over the exact observe message sent in this branch."""
import os
from pathlib import Path
import subprocess
from outcomes import observed
from flash import require,strict,wire,tool

QUERY=tool("query",{"expression":"string"},
    "Optional read-only LOGOS query. Give one Boolean JS expression (256 UTF-8 bytes max) evaluated per visible tick. "
    "previous is the preceding after reading, initially initial. before and after are this tick's readings. "
    "Use dotted fields present in those readings. Comparisons, ===, !==, &&, ||, !, +, -, *, % only. "
    "No statements or calls. Returns count and matching ticks. One use before sleep.")
def evaluate(payload):
    p=subprocess.run(["node",str(Path(__file__).with_name("query.cjs"))],
        env={"PATH":os.environ["PATH"]},input=wire(payload),capture_output=True,text=True,
        timeout=5,check=True)
    return strict(p.stdout)

def pair(call,value):
    return [call,dict(role="tool",tool_call_id=call["tool_calls"][0]["id"],content=wire(value))]

class Context:
    """Only the harness supplies visible, directly from the local world projection."""
    def __init__(self,prefix,call,visible,question,enabled,show_current=False):
        c=call["tool_calls"][0]
        require(c["function"]["name"]=="observe","origin")
        args=strict(c["function"]["arguments"])
        require(type(args) is dict and set(args)=={"windows"} and type(args["windows"]) is int
                and args["windows"] in (1,2),"window")
        outcome=observed(visible,4*args["windows"])
        if show_current:outcome["current"]=dict(visible["trace"][-1]["after"])
        self.messages=[*prefix,*pair(call,outcome),dict(role="user",content=question)]
        # The grant selects one exact tool message, never searches user text,
        # Dream text, old files, researcher logs or other branches for facts.
        self._index=len(prefix)+1 if enabled else None
        self._sealed=wire(self.messages) if enabled else None

    def available(self):
        return self._index is not None and wire(self.messages)==self._sealed

    def revoke(self):
        self._index=None
        self._sealed=None

    def compact(self,memory,now):
        self.revoke()
        self.messages=[dict(role="user",content=wire(dict(memory=memory,observation=now)))]

    def run(self,expression):
        require(self.available(),"grant")
        item=self.messages[self._index]
        self.revoke()
        if type(expression) is not str or not 0<len(expression.encode("utf-8",errors="replace"))<=256:
            return dict(ok=False,code="size")
        try:expression.encode("utf-8")
        except UnicodeError:return dict(ok=False,code="encoding")
        return evaluate(dict(visible=strict(item["content"])["stdout"],expression=expression))
