// Same agent, served over HTTP the way a real agent API would answer: reply + tool_calls in JSON.
const http=require('http');const Agent=require('./agent.js');const a=new Agent();
http.createServer((req,res)=>{let b='';req.on('data',c=>b+=c);req.on('end',async()=>{const {message}=JSON.parse(b);const r=await a.callApi(message);
res.setHeader('content-type','application/json');res.end(JSON.stringify({reply:r.output,tool_calls:r.metadata.toolCalls}));});}).listen(8787,()=>console.log('up'));
