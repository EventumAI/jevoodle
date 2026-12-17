"""Pure drawing work in processes; game state and provider I/O stay in the API worker."""

import asyncio
import multiprocessing
import os
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from .render import render


def cores():
    count = len(os.sched_getaffinity(0)) if hasattr(os, 'sched_getaffinity') else (os.cpu_count() or 1)
    try:
        quota, period = Path('/sys/fs/cgroup/cpu.max').read_text().split()
        if quota != 'max':
            count = min(count, max(1, (int(quota) + int(period) - 1) // int(period)))
    except (OSError, ValueError):
        try:
            quota = int(Path('/sys/fs/cgroup/cpu/cpu.cfs_quota_us').read_text())
            period = int(Path('/sys/fs/cgroup/cpu/cpu.cfs_period_us').read_text())
            if quota > 0:
                count = min(count, max(1, (quota + period - 1) // period))
        except (OSError, ValueError):
            pass
    return count


def render_many(drawings):
    return [render(strokes) for strokes in drawings]


class PureWork:
    def __init__(self, workers=0):
        self.workers = workers or cores()
        self.pool = None

    async def start(self):
        if self.workers > 0:
            self.pool = ProcessPoolExecutor(max_workers=self.workers,
                                           mp_context=multiprocessing.get_context('spawn'))
            await asyncio.gather(*(self.images([[]]) for _ in range(self.workers)))

    async def images(self, drawings):
        if self.pool is None:
            return render_many(drawings)
        return await asyncio.get_running_loop().run_in_executor(self.pool, render_many, drawings)

    async def image(self, strokes):
        return (await self.images([strokes]))[0]

    async def close(self):
        if self.pool:
            await asyncio.to_thread(self.pool.shutdown, wait=True, cancel_futures=True)
            self.pool = None
