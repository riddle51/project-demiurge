const test=require("node:test");
const {execFileSync}=require("node:child_process");
const path=require("node:path");
test("offline candidate views at every serialized Qwen decision boundary",()=>{
  execFileSync("python3",["-B",path.join(__dirname,"../experiments/port-audit/test_decisions.py")],
    {env:{PATH:process.env.PATH},timeout:90000});
});
