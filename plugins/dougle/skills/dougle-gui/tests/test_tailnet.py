import pytest

from dougle_gui.tailnet import Tailnet, TailnetError, parse


def test_reads_the_tailnet_address_and_machine_name():
    status = {"BackendState": "Running",
              "Self": {"TailscaleIPs": ["fd7a:115c:a1e0::1", "100.120.17.71"], "DNSName": "My-PC.tail51045d.ts.net."}}
    assert parse(status) == Tailnet("100.120.17.71", "my-pc.tail51045d.ts.net")
    assert parse(status).hosts == ("100.120.17.71", "my-pc.tail51045d.ts.net", "my-pc")


def test_refuses_when_stopped_or_without_a_tailnet_address():
    with pytest.raises(TailnetError, match="tailscale_not_running"):
        parse({"BackendState": "Stopped"})
    with pytest.raises(TailnetError, match="tailscale_no_address"):
        parse({"BackendState": "Running", "Self": {"TailscaleIPs": ["192.168.0.10"]}})
