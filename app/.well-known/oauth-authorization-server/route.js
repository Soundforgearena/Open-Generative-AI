import { metadata } from '../../../lib/cinexbridge/http.js';
export function GET(){return Response.json(metadata(),{headers:{'Cache-Control':'public,max-age=300'}});}
