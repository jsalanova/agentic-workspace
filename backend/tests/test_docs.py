from tests.conftest import mk_epic, mk_project


def test_doc_crud_and_cascade(client):
    pid = mk_project(client)
    eid = mk_epic(client, pid)
    url = "/api/epics/{}/docs/proposal".format(eid)
    assert client.get("/api/epics/{}/docs".format(eid)).json() == []
    assert client.get(url).status_code == 404

    r = client.put(url, json={"content": "# P", "author": "agent"})
    assert r.status_code == 200 and r.json()["updated_by"] == "agent"
    client.put(url, json={"content": "# P2"})
    assert client.get(url).json()["content"] == "# P2"
    assert [d["name"] for d in client.get("/api/epics/{}/docs".format(eid)).json()] == ["proposal"]

    assert client.put("/api/epics/{}/docs/Bad Name".format(eid), json={"content": "x"}).status_code == 409
    assert client.put("/api/epics/999/docs/x", json={"content": "x"}).status_code == 404

    assert client.delete(url).status_code == 204
    assert client.get(url).status_code == 404
