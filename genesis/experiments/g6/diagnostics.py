"""Classify a rejection without logging names, values, message text or exceptions."""
from flash import strict,parse

def cardinality(value):
    if type(value) is not list:return "invalid"
    return ("zero","one","many")[min(len(value),2)]

def diagnose(reply,phase,tools):
    shape={}
    def reject(code):return dict(code=code,shape=shape)
    choices=reply.get("choices") if type(reply) is dict else None
    shape["choices"]=cardinality(choices)
    if shape["choices"]!="one" or type(choices[0]) is not dict:return reject("choices")
    c=choices[0]
    msg=c.get("message")
    finish=c.get("finish_reason")
    shape["finish"]=finish if finish in ("stop","tool_calls","length","content_filter") else "other"
    if type(msg) is not dict or msg.get("role")!="assistant":return reject("message_role")
    calls=msg.get("tool_calls")
    content=msg.get("content")
    shape["calls"]=cardinality(calls)
    shape["content"]="null" if content is None else "invalid" if type(content) is not str else "text" if content.strip() else "blank"
    if phase=="dream":
        if finish!="stop" or calls:return reject("dream_envelope")
        try:d=strict(content)
        except Exception:return reject("dream_json")
        if type(d) is not dict or set(d)!={"dream"} or type(d["dream"]) is not str or not d["dream"].strip():
            return reject("dream_schema")
        return reject("dream_bytes")
    if finish not in ("stop","tool_calls"):return reject("finish")
    if shape["content"] not in ("null","blank"):return reject("mixed_content")
    if shape["calls"]!="one":return reject("call_count")
    call=calls[0]
    if type(call) is not dict or call.get("type")!="function":return reject("call_type")
    if type(call.get("id")) is not str or not 0<len(call["id"])<=256:return reject("call_id")
    fn=call.get("function")
    if type(fn) is not dict:return reject("function")
    spec=next((t["function"]["parameters"]["properties"] for t in tools if t["function"]["name"]==fn.get("name")),None)
    if spec is None:return reject("unoffered_tool")
    if type(fn.get("arguments")) is not str:return reject("argument_encoding")
    try:args=strict(fn["arguments"])
    except Exception:return reject("argument_json")
    if type(args) is not dict:return reject("argument_object")
    if set(args)!=set(spec):
        shape.update(extra=bool(set(args)-set(spec)),missing=bool(set(spec)-set(args)))
        return reject("argument_keys")
    if any(type(args[k]) is not (str if v["type"]=="string" else int) for k,v in spec.items()):
        return reject("argument_types")
    return reject("unknown")

def checked(reply,phase,tools,row):
    row["protocol"]=False
    try:result=parse(reply,phase,tools)
    except Exception:
        row.update(diagnose(reply,phase,tools))
        raise ValueError("protocol") from None
    finish=reply["choices"][0]["finish_reason"]
    row.update(finish=finish,protocol=True,decision="compact" if phase=="dream" else result[0])
    return result
