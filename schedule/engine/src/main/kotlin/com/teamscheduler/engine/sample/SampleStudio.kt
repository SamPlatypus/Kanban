package com.teamscheduler.engine.sample

import com.teamscheduler.engine.model.AgentProfile
import com.teamscheduler.engine.model.AutoCompletePolicy
import com.teamscheduler.engine.model.Availability
import com.teamscheduler.engine.model.BoardSettings
import com.teamscheduler.engine.model.BoardState
import com.teamscheduler.engine.model.IdGenerator
import com.teamscheduler.engine.model.Member
import com.teamscheduler.engine.model.MemberId
import com.teamscheduler.engine.model.MemberKind
import com.teamscheduler.engine.model.Priority
import com.teamscheduler.engine.model.RecurrenceRule
import com.teamscheduler.engine.model.RecurringSeries
import com.teamscheduler.engine.model.Role
import com.teamscheduler.engine.model.Task
import com.teamscheduler.engine.model.TaskId
import com.teamscheduler.engine.model.TaskStatus
import com.teamscheduler.engine.model.Visibility
import com.teamscheduler.engine.recurrence.RecurrenceMaterializer
import com.teamscheduler.engine.time.DateRange
import com.teamscheduler.engine.time.SlotStart
import com.teamscheduler.engine.time.WallClock
import com.teamscheduler.engine.time.WeekWindow
import java.time.LocalDate
import java.time.LocalDateTime

/**
 * Builds starter boards. The sample studio is anchored to "now" so its showcase conflicts
 * (a hand-off out of order, an agent over its parallel limit, a person and an agent fighting
 * over the staging database, a supervision gap…) are always in the upcoming days.
 */
object SampleStudio {

    val OWNER = MemberId("you")
    val MIRA = MemberId("mira")
    val THEO = MemberId("theo")
    val FORGE = MemberId("forge")
    val SCOUT = MemberId("scout")
    val SENTINEL = MemberId("sentinel")
    val RELAY = MemberId("relay")

    fun empty(ownerName: String = "You"): BoardState {
        val owner = Member(
            id = OWNER,
            name = ownerName.ifBlank { "You" },
            kind = MemberKind.HUMAN,
            role = Role.OWNER,
            skills = setOf("planning", "review"),
            availability = Availability.weekdays(9 * 60, 18 * 60),
            colorIndex = 0,
        )
        return BoardState(members = listOf(owner), settings = BoardSettings(viewerId = owner.id))
    }

    fun members(): List<Member> = listOf(
        Member(
            id = OWNER, name = "You", kind = MemberKind.HUMAN, role = Role.OWNER,
            skills = setOf("planning", "review", "kotlin", "product"),
            availability = Availability.weekdays(9 * 60, 18 * 60), dailyCapacityMinutes = 8 * 60, colorIndex = 0,
        ),
        Member(
            id = MIRA, name = "Mira Okafor", kind = MemberKind.HUMAN, role = Role.COLLABORATOR,
            skills = setOf("design", "ui", "copy"),
            availability = Availability.weekdays(10 * 60, 16 * 60), dailyCapacityMinutes = 5 * 60, colorIndex = 1,
        ),
        Member(
            id = THEO, name = "Theo Lindqvist", kind = MemberKind.HUMAN, role = Role.REVIEWER,
            skills = setOf("qa", "review", "release"),
            availability = Availability.weekdays(13 * 60, 18 * 60), dailyCapacityMinutes = 4 * 60, colorIndex = 2,
        ),
        Member(
            id = FORGE, name = "Forge", kind = MemberKind.AI_AGENT, role = Role.AGENT,
            skills = setOf("kotlin", "refactor", "tests", "backend"),
            availability = Availability.allWeek(6 * 60, 23 * 60), maxConcurrent = 2, dailyCapacityMinutes = 16 * 60, colorIndex = 3,
            agent = AgentProfile(engine = "Coding agent · repo write access", supervisorId = OWNER, requiresReview = true),
        ),
        Member(
            id = SCOUT, name = "Scout", kind = MemberKind.AI_AGENT, role = Role.AGENT,
            skills = setOf("research", "docs", "analysis", "copy"),
            availability = Availability.allWeek(6 * 60, 23 * 60), maxConcurrent = 3, dailyCapacityMinutes = 12 * 60, colorIndex = 4,
            agent = AgentProfile(engine = "Research agent · web + docs", supervisorId = OWNER, requiresReview = true),
        ),
        Member(
            id = SENTINEL, name = "Sentinel", kind = MemberKind.AI_AGENT, role = Role.AGENT,
            skills = setOf("tests", "ci", "qa"),
            availability = Availability.allWeek(6 * 60, 23 * 60), maxConcurrent = 2, dailyCapacityMinutes = 14 * 60, colorIndex = 5,
            agent = AgentProfile(engine = "QA agent · CI runners", supervisorId = THEO, requiresReview = false),
        ),
        Member(
            id = RELAY, name = "Relay", kind = MemberKind.AI_AGENT, role = Role.AGENT,
            skills = setOf("deploy", "release", "ci"),
            availability = Availability.allWeek(6 * 60, 23 * 60), maxConcurrent = 1, dailyCapacityMinutes = 6 * 60, colorIndex = 6,
            agent = AgentProfile(engine = "Release agent · store + deploy keys", supervisorId = OWNER, requiresSupervision = true, requiresReview = false),
        ),
    )

    /** Today if it is a weekday, then the following weekdays. */
    fun workdays(today: LocalDate, count: Int): List<LocalDate> {
        val out = mutableListOf<LocalDate>()
        var d = today
        while (out.size < count) {
            if (d.dayOfWeek.value <= 5) out += d
            d = d.plusDays(1)
        }
        return out
    }

    fun create(now: LocalDateTime, ids: IdGenerator): BoardState {
        val today = now.toLocalDate()
        val w = workdays(today, 4)
        val nowAbs = WallClock.absMinute(now)
        val tasks = mutableListOf<Task>()

        fun h(hour: Int, minute: Int = 0) = hour * 60 + minute

        fun add(
            key: String,
            title: String,
            assignee: MemberId?,
            day: LocalDate?,
            start: Int?,
            duration: Int,
            priority: Priority = Priority.P2,
            deps: List<String> = emptyList(),
            resources: Set<String> = emptySet(),
            skills: Set<String> = emptySet(),
            due: LocalDateTime? = null,
            reviewer: MemberId? = null,
            pinned: Boolean = false,
            visibility: Visibility = Visibility.TEAM,
            notes: String = "",
            createdDaysAgo: Long = 2,
            status: TaskStatus? = null,
        ): TaskId {
            val id = TaskId("sample-$key")
            val slotStart = if (day != null && start != null) SlotStart(day, start) else null
            val computedStatus = status ?: slotStart?.let {
                val s = it.absMinute
                when {
                    s + duration <= nowAbs -> TaskStatus.DONE
                    s < nowAbs -> TaskStatus.IN_PROGRESS
                    else -> TaskStatus.TODO
                }
            } ?: TaskStatus.TODO
            tasks += Task(
                id = id,
                title = title,
                notes = notes,
                priority = priority,
                status = computedStatus,
                assigneeId = assignee,
                reviewerId = reviewer,
                durationMinutes = duration,
                start = slotStart,
                due = due,
                dependsOn = deps.map { TaskId("sample-$it") }.toSet(),
                resources = resources,
                requiredSkills = skills,
                pinned = pinned,
                visibility = visibility,
                createdAt = now.minusDays(createdDaysAgo).withHour(9).withMinute(0),
                completedAt = if (computedStatus == TaskStatus.DONE) slotStart?.let { WallClock.toDateTime(it.absMinute + duration) } else null,
            )
            return id
        }

        // History (feeds autocomplete and the "done" lane).
        val lastWeek = today.minusDays(7)
        add("proto", "Prototype week grid", OWNER, lastWeek, h(10), 120, Priority.P1, skills = setOf("kotlin"), status = TaskStatus.DONE, createdDaysAgo = 12)
        add("privacy", "Write privacy policy draft", SCOUT, lastWeek.plusDays(1), h(11), 90, status = TaskStatus.DONE, createdDaysAgo = 11)
        add("crash-old", "Fix crash on rotation", FORGE, lastWeek.plusDays(2), h(14), 60, Priority.P1, skills = setOf("kotlin"), status = TaskStatus.DONE, createdDaysAgo = 9)

        // Upcoming work.
        add("pricing", "Competitor pricing research", SCOUT, w[0], h(14), 120, Priority.P3, skills = setOf("research"))
        add("design", "Design onboarding screens", MIRA, w[1], h(10), 120, skills = setOf("design"),
            notes = "Three screens: welcome, pick a palette, invite agents.")
        add("review-design", "Review onboarding designs", OWNER, w[1], h(11), 60, deps = listOf("design"))
        add("sync", "Implement offline sync queue", FORGE, w[1], h(13), 180, Priority.P1,
            resources = setOf("staging-db"), skills = setOf("kotlin", "backend"), reviewer = OWNER,
            due = w[2].atTime(17, 0), createdDaysAgo = 8,
            notes = "Persist mutations locally, replay with backoff. Keep the queue idempotent.")
        add("qa-staging", "Manual QA pass on staging", THEO, w[1], h(14), 60, resources = setOf("staging-db"), skills = setOf("qa"))
        add("schema", "Migrate settings schema", FORGE, w[1], h(13, 30), 90, resources = setOf("settings-store"), skills = setOf("kotlin"))
        add("theme-refactor", "Refactor theme engine", FORGE, w[1], h(14), 60, Priority.P3, skills = setOf("refactor"))
        add("unit-tests", "Write unit tests for sync", SENTINEL, w[2], h(10), 90, deps = listOf("sync"), skills = setOf("tests"))
        add("release-notes", "Release notes draft", SCOUT, w[2], h(11), 60, deps = listOf("sync"), skills = setOf("docs"))
        add("call", "Customer call: Lumen Labs", OWNER, w[2], h(15), 60, Priority.P1, pinned = true, visibility = Visibility.PRIVATE)
        add("roadmap", "Plan Q1 roadmap", OWNER, w[2], h(15, 30), 90, skills = setOf("planning"))
        add("icons", "Icon exploration", MIRA, w[2], h(17), 60, Priority.P3, skills = setOf("design"))
        add("bench", "Benchmark sync performance", SENTINEL, w[3], h(10), 60, deps = listOf("unit-tests"), skills = setOf("tests"))
        add("ship", "Ship beta build", RELAY, w[3], h(19), 30, Priority.P1, deps = listOf("unit-tests"),
            resources = setOf("play-console"), skills = setOf("release"))
        add("screenshots", "Update store screenshots", MIRA, w[3], h(13), 90, Priority.P3, due = w[3].atTime(12, 0), skills = setOf("design"))

        // Backlog.
        add("cold-start", "Fix crash on cold start", FORGE, null, null, 90, Priority.P0, skills = setOf("kotlin"),
            due = w[1].atTime(12, 0), createdDaysAgo = 1, notes = "Repro: kill app, open from widget. NPE in theme init.")
        add("a11y", "Accessibility audit", null, null, null, 120, skills = setOf("qa", "review"), createdDaysAgo = 10)
        add("flaky", "Investigate flaky CI job", null, null, null, 60, Priority.P1, skills = setOf("ci"), due = w[3].atTime(17, 0))
        add("blog", "Draft blog post: building with agents", SCOUT, null, null, 120, Priority.P3, skills = setOf("docs"), createdDaysAgo = 15)

        val series = listOf(
            RecurringSeries(
                id = com.teamscheduler.engine.model.SeriesId("series-triage"),
                title = "Triage inbox", assigneeId = OWNER, durationMinutes = 30, startMinute = h(9),
                rule = RecurrenceRule.Daily(weekdaysOnly = true), startDate = today,
                autoComplete = AutoCompletePolicy.CARRY_OVER, priority = Priority.P2,
            ),
            RecurringSeries(
                id = com.teamscheduler.engine.model.SeriesId("series-nightly"),
                title = "Nightly regression sweep", assigneeId = SENTINEL, durationMinutes = 45, startMinute = h(21),
                rule = RecurrenceRule.Daily(), startDate = today, autoComplete = AutoCompletePolicy.COMPLETE_AT_END,
                resources = setOf("ci-runners"), requiredSkills = setOf("tests"),
            ),
            RecurringSeries(
                id = com.teamscheduler.engine.model.SeriesId("series-planning"),
                title = "Weekly planning", assigneeId = OWNER, durationMinutes = 60, startMinute = h(9, 30),
                rule = RecurrenceRule.Weekly(days = setOf(1)), startDate = today, priority = Priority.P1,
            ),
            RecurringSeries(
                id = com.teamscheduler.engine.model.SeriesId("series-audit"),
                title = "Dependency audit", assigneeId = SCOUT, durationMinutes = 60, startMinute = h(8),
                rule = RecurrenceRule.Weekly(days = setOf(4)), startDate = today,
                autoComplete = AutoCompletePolicy.SKIP_IF_MISSED, requiredSkills = setOf("research"),
            ),
        )

        val base = BoardState(
            members = members(),
            tasks = tasks,
            series = series,
            settings = BoardSettings(viewerId = OWNER),
        )
        val week = WeekWindow.containing(today)
        val instances = RecurrenceMaterializer(ids).materialize(base, DateRange(week.start, week.start.plusWeeks(2).minusDays(1)), now)
        return base.copy(tasks = base.tasks + instances)
    }
}
