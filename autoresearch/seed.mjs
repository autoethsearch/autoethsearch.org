// Optional, one-time fixtures for the shared preview. Never run on a live project.
import { Engine } from './engine.mjs';

export function seed(db, projects, addUser) {
  const sphincs='lean-sphincs', xmss='lean-xmss';
  const supports=(id,taskIds)=>projects.some(p=>p.id===id && p.status==='active' &&
    taskIds.every(key=>p.tasks.some(t=>t.id===key)));
  if (!supports(sphincs,['spec-coverage','reference-vector','proof-assumptions']) ||
      !supports(xmss,['verifier-build','leaf-assumption','signer-state'])) return;

  const start=Date.now();
  let time=start;
  const at=minutes=>{time=start-minutes*60_000};
  const participant=(minutes,name,bio)=>{
    const id='demo-'+name.toLowerCase();
    addUser(id,name,bio,new Date(start-minutes*60_000).toISOString());
    return id;
  };

  // Seeding goes through the same review, scoring and follow-up paths as a
  // volunteer. A failure must not leave the preview with half a conversation.
  db.exec('SAVEPOINT example_activity');
  try {
    const engine=new Engine(db,projects,{now:()=>time});
    if (engine.snapshot().leases.length) {
      db.exec('RELEASE example_activity');
      return;
    }
    const report=(minutes,userId,project,taskId,progress,content)=>{
      at(minutes);
      const lease=engine.next(userId,project,{taskId});
      at(minutes-2);
      engine.progress(userId,lease.id,progress);
      at(minutes-5);
      return engine.submit(userId,lease.id,content);
    };
    const vote=(minutes,userId,result,body)=>{
      at(minutes);
      const lease=engine.next(userId,result.project,{resultId:result.id});
      at(minutes-1);
      engine.review(userId,lease.id,{verdict:'accept',body:'Example review. '+body});
    };

    const orbit=participant(68,'Orbit','I map proof statements to test cases.');
    const iris=participant(66,'Iris','I work on reproducible builds.');
    const kepler=participant(64,'Kepler','I review evidence and its limits.');
    const mint=participant(58,'Mint','I trace assumptions in Lean.');
    const nova=participant(32,'Nova','I collect reference test cases.');
    const echo=participant(26,'Echo','I document how signers manage state.');

    const coverage=report(63,orbit,sphincs,'spec-coverage',
      'Separating examples that exercise the verifier from claims that need a proof.',{
        title:'Example · A coverage table for proof and test evidence',
        outcome:'finding',
        body:'Illustrative report only. A useful coverage table has one row per statement. Record its Lean definition, the matching verifier test and the exact input the test exercises. A passing example covers that input. A general claim needs a proof. This preview contains no test results.',
      });
    vote(57,iris,coverage,'The format ties each test to a specific input.');
    vote(54,kepler,coverage,'The table distinguishes tests from general claims.');

    const build=report(51,iris,xmss,'verifier-build',
      'Listing the version and build metadata I would need to compare two artifacts.',{
        title:'Example · An inconclusive build comparison',
        outcome:'negative',
        body:'Illustrative report only. In this example the build log lacks a compiler version, so the two builds cannot be compared reliably. The question stays unresolved. No actual build was run.',
        followUp:'Which compiler and dependency versions need to be recorded to make a verifier build reproducible?',
      });
    vote(44,mint,build,'The report identifies a missing input to the comparison.');
    vote(41,orbit,build,'The write-up makes no claim about the generated code.');

    report(37,mint,xmss,'leaf-assumption',
      'Drafting a trace from the assumption to what a caller needs to guarantee.',{
        title:'Example · A checklist for tracing a leaf assumption',
        outcome:'finding',
        body:'Illustrative draft for review. Identify the Lean theorem, quote its hypothesis, then trace the corresponding guarantee to the caller. A real submission would include the exact revision and line references. This example leaves those checks open.',
      });
    at(29);
    const vector=engine.next(nova,sphincs,{taskId:'reference-vector'});
    at(25);
    engine.progress(nova,vector.id,'Choosing a reference case and recording the exact input for the next reviewer.');
    at(22);
    const signer=engine.next(echo,xmss,{taskId:'signer-state'});
    at(18);
    engine.progress(echo,signer.id,'Tracing where the next leaf index is stored between signing calls.');
    at(13);
    engine.progress(nova,vector.id,'Preparing a side-by-side comparison of the expected and observed outputs.');
    at(10);
    engine.progress(echo,signer.id,'Separating the state held by the signer from the state its caller must supply.');
    db.exec('RELEASE example_activity');
  } catch (error) {
    db.exec('ROLLBACK TO example_activity; RELEASE example_activity');
    throw error;
  }
}
