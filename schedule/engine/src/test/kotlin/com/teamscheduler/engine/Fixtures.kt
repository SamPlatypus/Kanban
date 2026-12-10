package com.teamscheduler.engine

import com.teamscheduler.engine.model.AgentProfile
import com.teamscheduler.engine.model.Availability
import com.teamscheduler.engine.model.BoardSettings
import com.teamscheduler.engine.model.BoardState
import com.teamscheduler.engine.model.Member
import com.teamscheduler.engine.model.MemberId
import com.teamscheduler.engine.model.MemberKind
import com.teamscheduler.engine.model.Priority
import com.teamscheduler.engine.model.Role
import com.teamscheduler.engine.model.Task
import com.teamscheduler.engine.model.TaskId
import com.teamscheduler.engine.model.TaskStatus
import com.teamscheduler.engine.time.SlotStart
import com.teamscheduler.engine.time.WeekWindow
import java.time.LocalDate
import java.time.LocalDateTime

/** Shared deterministic fixtures: the week of Monday 7 Dec 2026. */
object Fx {
    val MONDAY: LocalDate = LocalDate.of(2026, 12, 7)
    val WEEK = WeekWindow(MONDAY)
    val NOW: LocalDateTime = MONDAY.atTime(8, 0)

    /** A slot that ended before [NOW] (Sunday 10:00). */
    val SlotStartYesterday = SlotStart(MONDAY.minusDays(1), 10 * 60)

    fun day(offset: Int): LocalDate = MONDAY.plusDays(offset.toLong())
    fun at(dayOffset: Int, hour: Int, minute: Int = 0) = SlotStart(day(dayOffset), hour * 60 + minute)

    val OWNER = MemberId("owner")
    val ALICE = MemberId("alice")
    val BOB = MemberId("bob")
    val AGENT = MemberId("agent")
    val AGENT2 = MemberId("agent2")

    fun owner() = Member(
        OWNER, "Owner", MemberKind.HUMAN, Role.OWNER,
        skills = setOf("planning", "review", "kotlin"),
        availability = Availability.weekdays(9 * 60, 18 * 60),
    )

    fun human(id: MemberId, name: String, role: Role = Role.COLLABORATOR, skills: Set<String> = emptySet(), start: Int = 9, end: Int = 18) =
        Member(id, name, MemberKind.HUMAN, role, skills = skills, availability = Availability.weekdays(start * 60, end * 60))

    fun agent(
        id: MemberId,
        name: String,
        parallel: Int = 2,
        skills: Set<String> = setOf("kotlin", "tests"),
        supervisor: MemberId? = OWNER,
        requiresSupervision: Boolean = false,
        requiresReview: Boolean = true,
    ) = Member(
        id, name, MemberKind.AI_AGENT, Role.AGENT, skills = skills,
        availability = Availability.allWeek(6 * 60, 23 * 60), maxConcurrent = parallel, dailyCapacityMinutes = 16 * 60,
        agent = AgentProfile(supervisorId = supervisor, requiresSupervision = requiresSupervision, requiresReview = requiresReview),
    )

    fun task(
        id: String,
        assignee: MemberId? = OWNER,
        start: SlotStart? = null,
        duration: Int = 60,
        priority: Priority = Priority.P2,
        status: TaskStatus = TaskStatus.TODO,
        deps: Set<String> = emptySet(),
        resources: Set<String> = emptySet(),
        due: LocalDateTime? = null,
        skills: Set<String> = emptySet(),
        pinned: Boolean = false,
        createdAt: LocalDateTime = NOW.minusDays(1),
    ) = Task(
        id = TaskId(id),
        title = id.replaceFirstChar(Char::uppercase),
        priority = priority,
        status = status,
        assigneeId = assignee,
        durationMinutes = duration,
        start = start,
        due = due,
        dependsOn = deps.map(::TaskId).toSet(),
        resources = resources,
        requiredSkills = skills,
        pinned = pinned,
        createdAt = createdAt,
    )

    fun board(members: List<Member> = listOf(owner()), tasks: List<Task> = emptyList()) =
        BoardState(members = members, tasks = tasks, settings = BoardSettings(viewerId = OWNER))
}
