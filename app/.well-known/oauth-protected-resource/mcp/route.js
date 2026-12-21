import { protectedResource } from '../../../../lib/cinexbridge/http.js';
export function GET(){return Response.json(protectedResource(),{headers:{'Cache-Control':'public,max-age=300'}});}
