"""Exercise Stage 1 admission and transport faults with only local fixtures."""

import json, socket, tempfile
from decimal import Decimal
from pathlib import Path
from unittest.mock import patch
import stage1 as s

deck=s.load_deck()
template=s.load(s.STAGE/"review-template.json")
review={**template,"approved":True,"reviewer":"fixture","checked_at_utc":"2026-12-08T00:00:00Z","region":"fixture",
        "account_route_evidence":"synthetic","billing_evidence":"synthetic","rounding_evidence":"synthetic",
        "token_count_evidence":"synthetic","effective_model_version":"qwen3.7-flash-2026-07-15",
        "token_method":"provider_confirmed_full_request_upper_bound",
        "prompt_token_upper_bounds":dict.fromkeys(deck["bodies"],32000),
        "tariff_CNY_per_million":{"input":"0.20","cache_hit":"0.04","output":"0.80"},
        "max_rounding_and_fees_CNY_per_request":"0","approved_budget_CNY":"0.245088"}
approved=s.admission(review,deck)
assert Decimal(approved["admitted_no_cache_upper_CNY"])==Decimal("0.245088")
negatives={"incomplete_review":template,"mismatched_deck":{**review,"deck_sha256":"0"*64},
           "wrong_route":{**review,"endpoint":"https://wrong.invalid"},
           "quoted_byte_proxy":{**review,"token_method":"lexical"},
           "insufficient_budget":{**review,"approved_budget_CNY":"0.2"},
           "wrong_tier":{**review,"pricing_tier_prompt_cap":64000},
           "missing_hash":{**review,"prompt_token_upper_bounds":{}},
           "unsafe_hash":{**review,"prompt_token_upper_bounds":dict.fromkeys(deck["bodies"],32001)}}
for name, rejected in negatives.items():
    try: s.admission(rejected,deck)
    except ValueError: pass
    else: raise AssertionError(name)
with tempfile.TemporaryDirectory() as work, patch.object(socket.socket,"connect",side_effect=AssertionError("network")), patch.object(socket,"create_connection",side_effect=AssertionError("network")):
    root=Path(work)
    tests={}
    def fail_send(body,on_status):
        raise TimeoutError("text must not be retained")
    def fail_read(body,on_status):
        on_status(200)
        raise OSError("text must not be retained")
    def reject(body,on_status):
        on_status(429)
        return b"raw service body must not be retained"
    def no_usage(body,on_status):
        on_status(200)
        return s.packed({"model":s.MAAS_MODEL,"choices":[]})
    def output_over_bound(body,on_status):
        on_status(200)
        return s.packed({"model":s.MAAS_MODEL,"choices":[],"usage":{
            "prompt_tokens":2000,"prompt_tokens_details":{"cached_tokens":0},"completion_tokens":511}})
    def too_many(body,on_status):
        on_status(200)
        return s.packed({"model":s.MAAS_MODEL,"choices":[],"usage":{
            "prompt_tokens":32001,"prompt_tokens_details":{"cached_tokens":0},"completion_tokens":1}})
    for fn, reason in ((fail_send,"send_outcome_uncertain"),(fail_read,"response_read_failed"),
                       (reject,"non_200_response"),(no_usage,"usage_missing_or_inconsistent"),
                       (too_many,"token_bound_exceeded"), (output_over_bound,"token_bound_exceeded")):
        folder=root/fn.__name__
        path=s.campaign(folder,deck,approved,fn,"offline-dry-run")
        outcome=s.analyze(path,deck)
        assert outcome["requests_reserved"]==1 and outcome["unrun"]==35 and outcome["terminal"]["reason"]==reason
        assert "must not be retained" not in path.read_text()
        try: s.campaign(folder,deck,approved,fn,"offline-dry-run")
        except FileExistsError: pass
        else: raise AssertionError("campaign restarted")
        tests[fn.__name__]=reason
    sent=0
    def malformed_but_billable(body,on_status):
        global sent
        sent+=1
        on_status(200)
        return s.packed({"model":s.MAAS_MODEL,"choices":[],"usage":{
            "prompt_tokens":2000,"prompt_tokens_details":{"cached_tokens":0},"completion_tokens":1}})
    path=s.campaign(root/"valid-usage-invalid-protocol",deck,approved,malformed_but_billable,"offline-dry-run")
    outcome=s.analyze(path,deck)
    assert sent==36 and outcome["receipts"]==36 and all(r["protocol_valid"] is False for r in outcome["slots"])
    assert path.read_text().count('"prompt_tokens":2000')==36
    tests["invalid_protocol_kept_without_resend"]=True
    dry=s.dry_run(root/"socket-guarded-dry-run",deck)
    assert dry["receipts"]==36
    print(json.dumps({"admission_rejections":list(negatives),"fault_cases":tests,"socket_connections":0,
                      "credential_lookup":False,"reference_full_limit_CNY":approved["admitted_no_cache_upper_CNY"],
                      "dry_run_receipts":dry["receipts"]}, ensure_ascii=True,indent=2))
