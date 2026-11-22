from typing import Literal
from pydantic import BaseModel, Field


class DocumentMetadata(BaseModel):
    template: Literal["siet_project_report", "siet_project_synopsis"]
    project_title: str = Field(min_length=1, max_length=250)
    student_name: str = Field(min_length=1, max_length=150)
    university_roll_number: str = Field(min_length=1, max_length=40)
    supervisor_name: str = Field(min_length=1, max_length=150)
    department: str = "Computer Engineering"
    submission_month_year: str = ""
