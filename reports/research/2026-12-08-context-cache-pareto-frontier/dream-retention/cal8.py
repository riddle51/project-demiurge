"""Recount locked CAL8 sentence evidence separately from CAL14."""
import json
from pathlib import Path

def main(folder):
    def get(name):
        return json.loads((folder/f"CAL8_{name}.json").read_text(encoding="utf-8"))
    items=get("FIXTURES")
    spans=get("SEALED")
    votes=get("VOTES")
    if len(items)!=8 or len(spans)!=4 or len(votes)!=4:raise ValueError("size")
    for group,idx in (("F",(0,1)),("S",(2,3))):
        positive=bad=miss=agree=neg_correct=fail=0
        hits=[0,0]
        for i,(text,_,truth,needed) in enumerate(items):
            pair=[votes[r][i] for r in idx]
            agree+=pair[0]==pair[1]
            for j,r in enumerate(idx):
                if len(votes[r])!=8 or len(spans[r])!=8 or pair[j] not in set("CPOXU"):raise ValueError("coverage")
                sets=spans[r][i].split("|")
                if any(not s or not set(s)<=set(str(k+1) for k in range(text.count("。"))) for s in sets):
                    raise ValueError("sentence")
                hits[j]+=pair[j]==truth
                if truth=="C":fail+=not any(set(needed)<=set(s) for s in sets)
            if truth=="C":
                positive+=pair==["C","C"]
                miss+="C" not in pair
            else:
                bad+="C" in pair
                neg_correct+=pair==[truth,truth]
        print(group,dict(joint=positive,false_positive=bad,both_miss=miss,hit=hits,agreement=agree,
              evidence_fail=fail,negative_correct=neg_correct,passed=positive==4 and bad==fail==0 and neg_correct==4))

if __name__=="__main__":
    main(Path(__file__).parent)
