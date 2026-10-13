def test_own_host_and_origin_allowed(client):
    assert client.get("/api/health", headers={"Origin": "http://localhost:8000"}).status_code == 200
    assert client.get("/api/health").status_code == 200  # aw CLI / curl: no Origin


def test_foreign_host_rejected(client):
    r = client.get("/api/health", headers={"Host": "evil.example.com"})
    assert r.status_code == 403


def test_foreign_origin_rejected_even_on_post(client):
    r = client.post("/api/repos", json={"name": "x", "path": "x"}, headers={"Origin": "https://evil.example.com"})
    assert r.status_code == 403
