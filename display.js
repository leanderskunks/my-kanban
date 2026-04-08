export function renderBoard(kanbanData) {
  // Clear terminal
  process.stdout.write('\x1Bc');
  
  if (!kanbanData || !kanbanData.columns || !kanbanData.tasks) {
    console.log('No kanban data available');
    return;
  }
  
  const now = new Date();
  const timestamp = now.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true
  });
  
  // Header
  console.log('=' .repeat(80));
  console.log('AI AGENT KANBAN — ' + timestamp);
  console.log('=' .repeat(80));
  console.log();
  
  const columns = kanbanData.columns;
  const tasks = kanbanData.tasks;
  
  // Priority symbols
  function getPrioritySymbol(priority) {
    switch (priority) {
      case 'high': return '[!!!]';
      case 'medium': return '[!! ]';
      case 'low': return '[!  ]';
      default: return '[   ]';
    }
  }
  
  // Render each column
  for (let i = 0; i < columns.length; i++) {
    const columnName = columns[i];
    const columnTasks = tasks.filter(t => t.column === columnName);
    
    // Column header
    console.log(columnName.toUpperCase().padEnd(20) + '(' + columnTasks.length + ')');
    console.log('-'.repeat(40));
    
    if (columnTasks.length === 0) {
      console.log('  (empty)');
    } else {
      for (const task of columnTasks) {
        const prioritySymbol = getPrioritySymbol(task.priority);
        console.log(`  ${prioritySymbol} ${task.title}`);
        
        if (task.agent) {
          console.log(`      Agent: ${task.agent} | Step: ${task.step}/${task.totalSteps}`);
        } else {
          console.log(`      Agent: — | Step: ${task.step}/${task.totalSteps}`);
        }
        
        if (columnTasks.column === 'blocked' && task.blockerType) {
          console.log(`      Blocker: ${task.blockerType}`);
        }
        
        if (task.artifacts && task.artifacts.length > 0) {
          console.log(`      Artifacts: ${task.artifacts.length} file(s)`);
        }
        
        console.log();
      }
    }
    
    // Space between columns
    if (i < columns.length - 1) {
      console.log();
    }
  }
  
  // Recent events section
  console.log('='.repeat(80));
  console.log('RECENT EVENTS');
  console.log('-'.repeat(40));
  
  const eventLog = kanbanData.eventLog || [];
  const recentEvents = eventLog.slice(-5).reverse();
  
  if (recentEvents.length === 0) {
    console.log('  (no events yet)');
  } else {
    for (const event of recentEvents) {
      const eventTime = new Date(event.timestamp || event.createdAt).toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true
      });
      
      console.log(`  ${eventTime} | ${event.agentName || 'System'} → ${event.to}: ${event.reason}`);
    }
  }
  
  console.log('='.repeat(80));
}
