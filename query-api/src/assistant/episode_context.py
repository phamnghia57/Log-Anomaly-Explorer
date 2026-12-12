"""Evidence snapshot captured once, before starting an episode chat turn."""

from dataclasses import dataclass
from datetime import datetime

from ..incident_evidence import EpisodeSamples


@dataclass(frozen=True)
class EpisodeContext:
    episode_id: str
    start: datetime
    end: datetime
    samples: EpisodeSamples

    def summary(self) -> str:
        details = []
        if not self.samples.logs:
            details.append("Không có log mẫu còn đọc được cho đợt.")
        if not self.samples.scores:
            details.append("Không có điểm score có đủ bằng chứng thuộc đợt.")
        if self.samples.missing_logs:
            details.append(f"{self.samples.missing_logs} log có tham chiếu nhưng không còn đọc được.")
        if self.samples.incomplete or self.samples.truncated:
            details.append("Kho bằng chứng chỉ có dữ liệu một phần.")
        return " ".join(details) or "Bằng chứng log là mẫu giới hạn."
