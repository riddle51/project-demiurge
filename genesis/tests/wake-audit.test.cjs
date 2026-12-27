const test=require("node:test");
const {execFileSync}=require("node:child_process");
const path=require("node:path");
test("G14 offline Wake-only and Context serialization boundaries",()=>{
  execFileSync("python3",["-B",path.join(__dirname,"../experiments/port-audit/test_wake.py")],
    {env:{PATH:process.env.PATH},timeout:60000});
});
