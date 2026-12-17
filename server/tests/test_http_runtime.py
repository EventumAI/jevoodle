"""Guard the automatic HTTP stack used by both container entrypoints."""

import platform
import sys

import pytest
import uvicorn


@pytest.mark.skipif(
    sys.platform in ("win32", "cygwin") or platform.python_implementation() != "CPython",
    reason="The production container uses CPython on Linux",
)
def test_uvicorn_auto_uses_compiled_loop_and_parser():
    import uvloop
    from uvicorn.protocols.http.httptools_impl import HttpToolsProtocol

    async def app(scope, receive, send):
        pass

    config = uvicorn.Config(app, log_config=None, lifespan="off")
    config.load()
    assert config.http_protocol_class is HttpToolsProtocol
    loop = config.get_loop_factory()()
    try:
        assert isinstance(loop, uvloop.Loop)
    finally:
        loop.close()
