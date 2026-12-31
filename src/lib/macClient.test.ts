import test from 'node:test';
import assert from 'node:assert/strict';
import {localReply,type Entry} from './macClient';
const entries:Entry[]=[{id:'notes',label:'Notes',description:'',group:'Apps'},{id:'downloads',label:'Downloads',description:'',group:'Folders'},{id:'save-note',label:'Save note',description:'',group:'Notes'}];
test('Local shortcuts match entire utterances and preserve note text',()=>{
 assert.deepEqual(localReply('Open Notes and Downloads.',entries).actions,['notes','downloads']);
 assert.deepEqual(localReply('save note: Call Mom at 5.',entries),{answer:'Call Mom at 5.',actions:['save-note']});
 assert.deepEqual(localReply('open Notes then send it',entries).actions,[]);
});
