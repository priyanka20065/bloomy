import { useState } from 'react'
import { partnerApi, taskPatch } from '../../lib/partner'
import type { RecordView } from '../../lib/records'
import { buildTask, completeTask, groupTasks, reopenTask, taskData, type Task, type TaskData } from '../../lib/tasks'
import { QuickAdd } from '../tasks/QuickAdd'
import { TaskEditor } from '../tasks/TaskEditor'
import { TaskRow } from '../tasks/TaskRow'
import { useToast } from '../ui/Toast'

const toTask = (r: RecordView<TaskData>): Task => ({ ...r.data, id: r.id, date: r.date, createdAt: r.createdAt, updatedAt: r.updatedAt })
const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong')

interface Props {
  name: string
  records: readonly RecordView<TaskData>[]
  today: string
  /** Called after a change was saved so the view reloads. */
  onChanged: () => void
}

/**
 * The partner's tasks. They can be read; the ones I added myself (`addedBy: 'partner'`) can also be
 * completed, edited and deleted. Their own tasks are read-only.
 */
export function PartnerTasks({ name, records, today, onChanged }: Props) {
  const toast = useToast()
  const [editing, setEditing] = useState<Task | null | 'new'>(null)
  const [newTitle, setNewTitle] = useState('')
  const tasks = records.map(toTask)
  const groups = groupTasks(tasks, today)

  const run = async (action: () => Promise<unknown>): Promise<boolean> => {
    try {
      await action()
      onChanged()
      return true
    } catch (e) {
      toast.show(message(e), 'error')
      return false
    }
  }

  const add = (data: Partial<TaskData>, due: string | null) => {
    const built = buildTask(data, due)
    if ('error' in built) {
      toast.show(built.error, 'error')
      return Promise.resolve(false)
    }
    return run(() => partnerApi.addTask(built.date, built.data))
  }

  const save = (task: Task, patch: Partial<TaskData>, due: string | null) => {
    const before = taskData(task)
    const built = buildTask({ ...before, ...patch }, due)
    if ('error' in built) {
      toast.show(built.error, 'error')
      return Promise.resolve(false)
    }
    return run(() => partnerApi.updateTask(task.id, built.date, taskPatch(before, built.data)))
  }

  const toggle = (task: Task) => {
    const before = taskData(task)
    const next = task.done === true ? reopenTask(task) : completeTask(task, today)
    void run(() => partnerApi.updateTask(task.id, next.date, taskPatch(before, next.data)))
  }

  return (
    <section aria-labelledby="partner-tasks-heading" className="flex flex-col gap-3">
      <h3 id="partner-tasks-heading" className="font-title-md text-title-md text-on-surface">
        {name}&rsquo;s tasks
      </h3>
      <QuickAdd
        onAdd={(title, due) => add({ title }, due)}
        onMore={(title) => {
          setNewTitle(title)
          setEditing('new')
        }}
      />
      {groups.length === 0 ? (
        <p className="font-body-md text-body-md text-on-surface-variant">No tasks yet.</p>
      ) : (
        groups.map((g) => (
          <div key={g.key}>
            <h4 className="mb-2 font-label-lg text-label-lg text-on-surface-variant">{g.label}</h4>
            <ul className="flex flex-col gap-2">
              {g.tasks.map((task) => (
                <TaskRow
                  key={task.id}
                  task={task}
                  today={today}
                  leaving={false}
                  readOnly={task.addedBy !== 'partner'}
                  addedByLabel="Added by you"
                  onToggle={toggle}
                  onEdit={setEditing}
                />
              ))}
            </ul>
          </div>
        ))
      )}
      {editing && (
        <TaskEditor
          task={editing === 'new' ? null : editing}
          initialTitle={editing === 'new' ? newTitle : editing.title}
          onSave={(data, due) => (editing === 'new' ? add(data, due) : save(editing, data, due))}
          onClose={() => setEditing(null)}
          onDelete={
            editing === 'new'
              ? undefined
              : async () => {
                  await run(() => partnerApi.removeTask(editing.id))
                  setEditing(null)
                }
          }
        />
      )}
    </section>
  )
}
