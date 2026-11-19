import {cookies} from 'next/headers';
import {NextResponse} from 'next/server';
import {randomBytes} from 'node:crypto';
import {CodeChallengeMethod} from 'google-auth-library';
import {authenticatedIdentity,AccessError} from '@/lib/supabase/workspace';
import {googleConfig,googleRPC,oauthClient} from '@/lib/google-server';
import {encryptGoogle} from '@/lib/google-crypto';
export async function GET(){try{const {supabase,ownerId}=await authenticatedIdentity();await googleRPC(supabase,'status');const config=googleConfig();if(!config)return NextResponse.json({message:'A conexão do Google ainda não foi configurada.'},{status:503});const client=oauthClient(),state=randomBytes(32).toString('base64url'),{codeVerifier,codeChallenge}=await client.generateCodeVerifierAsync();(await cookies()).set('nail-google-state',encryptGoogle({state,ownerId,codeVerifier,expires:Date.now()+600000},config.secret),{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'lax',path:'/api/google',maxAge:600});return NextResponse.redirect(client.generateAuthUrl({access_type:'offline',prompt:'consent',scope:['https://www.googleapis.com/auth/calendar.events.readonly','https://www.googleapis.com/auth/calendar.calendarlist.readonly'],state,code_challenge:codeChallenge,code_challenge_method:CodeChallengeMethod.S256}));}catch(error){return NextResponse.json({message:'Entre na sua conta para conectar o Google.'},{status:error instanceof AccessError?error.status:503});}}
