from tests.conftest import mk_epic, mk_project, mk_repo


def test_journal_crud_and_context(client):
    eid = mk_epic(client, mk_project(client, repo=mk_repo(client)))
    url = "/api/epics/{}/journal".format(eid)
    n = client.post(url, json={"kind": "discarded", "content": "Redis cache\nis out"})
    assert n.status_code == 201 and n.json()["author"] == "human"
    assert client.post(url, json={"kind": "bogus", "content": "x"}).status_code == 409
    nid = client.post(url, json={"kind": "achieved", "content": "Endpoint done"}).json()["id"]
    assert client.patch("{}/{}".format(url, nid), json={"content": "Endpoint done and tested"}).json()["kind"] == "achieved"
    assert [x["kind"] for x in client.get(url).json()] == ["discarded", "achieved"]

    combined = client.get("/api/epics/{}/context".format(eid)).json()["combined"]
    assert "[discarded] Redis cache is out" in combined and "[achieved] Endpoint done and tested" in combined

    assert client.delete("{}/{}".format(url, nid)).status_code == 204
    assert client.delete("{}/{}".format(url, nid)).status_code == 404
    assert client.delete("/api/epics/{}".format(eid)).status_code == 204
