"""Private Linux user service: provision a dedicated Lite workspace, then accept one explicit bind per socket invocation."""
import http.client
import json
import os
from pathlib import Path
import secrets
import socket
import sys
import time
import re

PORT = 18549
BASE = 'http://127.0.0.1:8083/v1'
MODEL = 'Neuralwatt/qwen3-embedding-8b'
PROFILE = Path('workspace.json')


def check(condition):
    if not condition:
        raise RuntimeError('Unexpected local service response')


def call(path, body=None, auth=None, method=None):
    client = http.client.HTTPConnection('127.0.0.1', PORT, timeout=15)
    try:
        client.request(method or ('GET' if body is None else 'POST'), '/api/v1/' + path,
                       None if body is None else json.dumps(body).encode(),
                       {'Content-Type': 'application/json', **(auth or {})})
        response = client.getresponse()
        check(response.status in (200, 201))
        result = json.loads(response.read(1048577))
        check(result.get('success') is True)
        return result
    finally:
        client.close()


def login(creds):
    result = call('auth/login', creds)
    return {'Authorization': 'Bearer ' + result['token']}, result['active_tenant']['id']


def initialize():
    # Only for an empty, dedicated Lite data directory, before disabling registration.
    check(not PROFILE.exists())
    creds = {'email': 'knowledge-' + secrets.token_hex(8) + '@example.invalid',
             'password': 'Ab1!' + secrets.token_hex(13)}
    with PROFILE.open('x') as stream:
        json.dump({'creds': creds}, stream)
    call('auth/register', dict(username='Knowledge', **creds))
    admin, tenant = login(creds)
    model = call('models', dict(name=MODEL, type='Embedding', source='remote', parameters=dict(
        provider='openai', base_url=BASE, embedding_parameters=dict(dimension=4096, truncate_prompt_tokens=8192))), admin)['data']['id']
    kb = call('knowledge-bases', dict(name='Approved Knowledge', type='document', embedding_model_id=model,
        indexing_strategy=dict(keyword_enabled=True, vector_enabled=True, wiki_enabled=False, graph_enabled=False)), admin)['data']['id']
    temp = PROFILE.with_suffix('.new')
    with temp.open('x') as stream:
        json.dump(dict(creds=creds, tenant=tenant, model=model, kb=kb), stream)
    temp.replace(PROFILE)


def bind(key):
    check(re.fullmatch(r'sk-bf-[!-~]{4,1018}', key))
    profile = json.loads(PROFILE.read_text())
    kb, model = profile['kb'], profile['model']
    admin, tenant = login(profile['creds'])
    check(tenant == profile['tenant'])
    row = call('models/' + model, auth=admin)['data']
    params = row['parameters']
    check(row['name'] == MODEL and row['type'] == 'Embedding' and row['source'] == 'remote'
          and params['base_url'] == BASE and not params.get('custom_headers')
          and params['embedding_parameters']['dimension'] == 4096)
    check(call('knowledge-bases/' + kb, auth=admin)['data']['embedding_model_id'] == model)
    # Only the encrypted credential field, never custom_headers (ordinary metadata).
    call('models/' + model + '/credentials', {'api_key': key}, admin, 'PUT')
    scoped = call(f'tenants/{tenant}/api-keys', dict(name='Knowledge-' + secrets.token_hex(5), full_access=False,
                  capabilities=['retrieve', 'ingest'], knowledge_base_ids=[kb]), admin)['data']
    try:
        check(scoped['full_access'] is False and scoped['knowledge_base_ids'] == [kb]
              and sorted(scoped['capabilities']) == ['ingest', 'retrieve'])
        auth = {'X-API-Key': scoped['token']}
        sample = 'The orchard contains tangerines and kumquats.'
        page = call(f'knowledge-bases/{kb}/knowledge/manual', dict(title='Connection test', content=sample, status='publish'), auth)['data']
        check(page['knowledge_base_id'] == kb and re.fullmatch('[a-zA-Z0-9_-]+', page['id']))
        path = 'knowledge/' + page['id']
        try:
            for _ in range(25):
                time.sleep(1)
                status = call(path, auth=auth)['data']['parse_status']
                if status in ('completed', 'failed'):
                    break
            check(status == 'completed')
            hits = call('knowledge-search', dict(query=sample, knowledge_base_ids=[kb],
                        match_count=5, disable_keywords_match=True), auth)['data']
            check(any(item['knowledge_id'] == page['id'] for item in hits))
        finally:
            call(path, auth=auth, method='DELETE')
        return dict(base=kb, key=scoped['token'])
    except Exception:
        call(f"tenants/{tenant}/api-keys/{scoped['id']}", auth=admin, method='DELETE')
        raise


def serve():
    # systemd Accept=yes supplies an already connected owner-private Unix socket.
    with socket.socket(fileno=0) as peer:
        peer.settimeout(5)
        try:
            key = peer.makefile('rb').readline(1026)
            check(key.endswith(b'\n'))
            response = bind(key[:-1].decode('ascii'))
        except Exception:
            response = {'failed': True}
        peer.sendall(json.dumps(response).encode())


if __name__ == '__main__':
    os.umask(0o077)
    if sys.argv[1:] == ['init']:
        initialize()
    elif sys.argv[1:] == ['serve']:
        serve()
