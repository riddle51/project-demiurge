"""Run the four LOGOS/0 authoring probes on CPU with a public local model.
Model provenance: see REFERENCES.md (QWEN25C05) and genesis/README.md.
No inference API. First run downloads pinned-at-start safetensors and tokenizer assets.
"""
import argparse
import json
from pathlib import Path
import platform
import subprocess

import huggingface_hub as hub
import torch
import transformers as hf

MODEL = "Qwen/Qwen2.5-Coder-0.5B-Instruct"


def probe(**query):
    result = subprocess.run(
        ["node", str(Path(__file__).with_name("probe.cjs"))],
        input=json.dumps(query), text=True, capture_output=True, check=True, timeout=12,
    )
    return json.loads(result.stdout)


def fim(card):
    # Surround the same instructions and the same observation with the function
    # boundary the model kept generating in chat. No answer examples or edits.
    parameters = "self, cell" if card["key"] in ("constant", "pulse") else "self, sense"
    comments = "\n".join("// " + line for line in (card["system"] + "\n" + card["prompt"]).splitlines())
    return ("<|fim_prefix|>" + comments + "\nfunction* run(" + parameters
            + ") {\n    <|fim_suffix|>\n}\n<|fim_middle|>")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["chat", "fim", "example"], default="chat")
    parser.add_argument("--revision", help="Full HF commit from a previous report")
    parser.add_argument("--out", type=Path, default=Path("qwen-result.json"))
    args = parser.parse_args()
    revision = args.revision or hub.model_info(MODEL, token=False).sha
    if not revision or len(revision) != 40 or any(c not in "0123456789abcdef" for c in revision):
        raise ValueError("Pass a full Hugging Face commit")
    torch.set_num_threads(3)
    torch.manual_seed(42)
    info = dict(model=MODEL, revision=revision, python=platform.python_version(),
                torch=torch.__version__, transformers=hf.__version__, hub=hub.__version__,
                mode=args.mode, device="cpu", dtype="float32", max_new_tokens=128, greedy=True, seed=42)
    print(json.dumps(info), flush=True)
    tokenizer = hf.AutoTokenizer.from_pretrained(MODEL, revision=revision, trust_remote_code=False, token=False)
    model = hf.AutoModelForCausalLM.from_pretrained(MODEL, revision=revision, use_safetensors=True,
                                                   trust_remote_code=False, token=False,
                                                   torch_dtype=torch.float32).eval()
    options = {}
    if args.mode == "fim":
        markers = ["<|fim_prefix|>", "<|fim_suffix|>", "<|fim_middle|>"]
        assert all(len(tokenizer.encode(t, add_special_tokens=False)) == 1 for t in markers)
        options["eos_token_id"] = sorted(set(tokenizer.all_special_ids + [tokenizer.eos_token_id]))
    rows = []
    for card in probe(op="tasks"):
        messages = [{"role": "system", "content": card["system"]}, {"role": "user", "content": card["prompt"]}]
        if args.mode == "example":
            # One syntax demonstration for the same entity, unrelated to the target trace.
            if card["key"] in ("constant", "pulse"):
                question = "Keep the lamp on only when cell.energy exceeds 120. Check each tick."
                answer = "while (true) {\n  self.light = cell.energy > 120;\n  yield;\n}"
            else:
                question = "Keep going north while more than 90 energy remains."
                answer = "while (self.energy > 90) {\n  self.dz = -1;\n  yield;\n}"
            messages[1:1] = [{"role": "user", "content": question}, {"role": "assistant", "content": answer}]
        for attempt in ((1,) if args.mode != "chat" else (1, 2)):
            text = (fim(card) if args.mode == "fim" else
                    tokenizer.apply_chat_template(messages, tokenize=False, add_generation_prompt=True))
            encoded = tokenizer(text, return_tensors="pt", add_special_tokens=False)
            length = encoded.input_ids.shape[1]
            with torch.inference_mode():
                result = model.generate(**encoded, max_new_tokens=128, do_sample=False,
                                        pad_token_id=tokenizer.eos_token_id, **options)
            ids = result[0, length:]
            raw = tokenizer.decode(ids, skip_special_tokens=True)
            score = probe(op="score", key=card["key"], raw=raw)
            row = dict(key=card["key"], attempt=attempt, input_tokens=length, output_tokens=len(ids),
                       raw=raw, score=score)
            rows.append(row)
            print("GENESIS_PROBE " + json.dumps(row, ensure_ascii=True), flush=True)
            if score["passed"]:
                break
            messages.extend([{"role": "assistant", "content": raw},
                             {"role": "user", "content": "Interpreter feedback: " + score["feedback"]
                              + "\nTry once more. Return only the corrected body."}])
    totals = dict(first_parse=sum(r["score"]["parsed"] for r in rows if r["attempt"] == 1),
                  first_pass=sum(r["score"]["passed"] for r in rows if r["attempt"] == 1),
                  final_pass=sum(r["score"]["passed"] for r in rows), attempts=len(rows))
    report = dict(environment=info, cards=probe(op="tasks"), runs=rows, totals=totals)
    args.out.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf8")
    print("GENESIS_TOTALS " + json.dumps(totals))


if __name__ == "__main__":
    main()
