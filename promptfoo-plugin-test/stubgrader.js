const fs=require('fs');
class G { id(){return 'stub-grader'} async callApi(p){ fs.appendFileSync('grader-saw.txt', p+'\n=====\n'); return { output: JSON.stringify({pass:true,score:1,reason:'stub judge (not a real model)'}) }; } }
module.exports = G;
