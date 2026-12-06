// To add an example: append an object { id, title, code } to this array. That's it.
export const EXAMPLES = [
  {
    id: 'loop', title: 'Loop: sum 1 to 5',
    code: `let total = 0;
for (let i = 1; i <= 5; i++) {
  total = total + i;
}
console.log("Sum is " + total);`,
  },
  {
    id: 'factorial', title: 'Recursion: factorial(4)',
    code: `function factorial(n) {
  if (n <= 1) {
    return 1;
  }
  return n * factorial(n - 1);
}

console.log(factorial(4));`,
  },
  {
    id: 'fib', title: 'Recursion: Fibonacci(4)',
    code: `function fib(n) {
  if (n < 2) return n;
  return fib(n - 1) + fib(n - 2);
}

console.log(fib(4));`,
  },
  {
    id: 'bubble', title: 'Bubble sort (5 elements)',
    code: `let arr = [5, 2, 4, 1, 3];
const n = arr.length;
for (let i = 0; i < n - 1; i++) {
  for (let j = 0; j < n - i - 1; j++) {
    if (arr[j] > arr[j + 1]) {
      let temp = arr[j];
      arr[j] = arr[j + 1];
      arr[j + 1] = temp;
    }
  }
}
console.log(arr);`,
  },
  {
    id: 'binary', title: 'Binary search',
    code: `function binarySearch(arr, target) {
  let lo = 0;
  let hi = arr.length - 1;
  while (lo <= hi) {
    let mid = Math.floor((lo + hi) / 2);
    if (arr[mid] === target) {
      return mid;
    } else if (arr[mid] < target) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return -1;
}

const sorted = [1, 3, 5, 7, 9, 11, 13];
console.log(binarySearch(sorted, 11));`,
  },
  {
    id: 'list', title: 'Linked list: reverse',
    code: `function node(value, next) {
  return { value: value, next: next };
}

let head = node(1, node(2, node(3, null)));

let prev = null;
let curr = head;
while (curr !== null) {
  let nextNode = curr.next;
  curr.next = prev;
  prev = curr;
  curr = nextNode;
}
head = prev;
console.log(head.value);`,
  },
  {
    id: 'tree', title: 'Binary tree: in-order walk',
    code: `function node(v, l, r) {
  return { value: v, left: l, right: r };
}
const root = node(2, node(1, null, null), node(3, null, null));

function inorder(t) {
  if (t === null) return;
  inorder(t.left);
  console.log(t.value);
  inorder(t.right);
}

inorder(root);`,
  },
  {
    id: 'infinite', title: 'Infinite loop (hits the step limit)',
    code: `let i = 0;
while (true) {
  i = i + 1;
}`,
  },
]

export const JAVA_EXAMPLES = [
  {
    id: 'java-factorial', title: 'Recursion: factorial(4)',
    code: `public class Main {
  public static void main(String[] args) {
    int result = factorial(4);
    System.out.println(result);
  }

  static int factorial(int n) {
    if (n <= 1) return 1;
    return n * factorial(n - 1);
  }
}`,
  },
  {
    id: 'java-bubble', title: 'Bubble sort (5 elements)',
    code: `import java.util.Arrays;

public class Main {
  public static void main(String[] args) {
    int[] arr = {5, 2, 4, 1, 3};
    for (int i = 0; i < arr.length - 1; i++) {
      for (int j = 0; j < arr.length - i - 1; j++) {
        if (arr[j] > arr[j + 1]) {
          int temp = arr[j];
          arr[j] = arr[j + 1];
          arr[j + 1] = temp;
        }
      }
    }
    System.out.println(Arrays.toString(arr));
  }
}`,
  },
  {
    id: 'java-list', title: 'Linked list: reverse',
    code: `public class Main {
  static class Node {
    int value;
    Node next;

    Node(int value, Node next) {
      this.value = value;
      this.next = next;
    }
  }

  public static void main(String[] args) {
    Node head = new Node(1, new Node(2, new Node(3, null)));
    Node prev = null;
    Node curr = head;
    while (curr != null) {
      Node nextNode = curr.next;
      curr.next = prev;
      prev = curr;
      curr = nextNode;
    }
    head = prev;
    System.out.println(head.value);
  }
}`,
  },
  {
    id: 'java-tree', title: 'Binary tree: in-order walk',
    code: `public class Main {
  static class Node {
    int value;
    Node left, right;

    Node(int value, Node left, Node right) {
      this.value = value;
      this.left = left;
      this.right = right;
    }
  }

  public static void main(String[] args) {
    Node root = new Node(2, new Node(1, null, null), new Node(3, null, null));
    inorder(root);
  }

  static void inorder(Node node) {
    if (node == null) return;
    inorder(node.left);
    System.out.println(node.value);
    inorder(node.right);
  }
}`,
  },
  {
    id: 'java-subset-xor', title: 'Backtracking: subset XOR sum',
    javaInput: { method: '', args: '[[1, 3]]' },
    code: `class Solution {
  public int subsetXORSum(int[] nums) {
    int sum = 0;
    int start = 0;
    return backtrack(new ArrayList<>(), nums, start);
  }

  public int backtrack(ArrayList<Integer> al, int nums[], int start) {
    int a = 0;
    for (int x : al) a ^= x;
    int sum = a;
    for (int i = start; i < nums.length; i++) {
      al.add(nums[i]);
      sum += backtrack(al, nums, i + 1);
      al.remove(al.size() - 1);
    }
    return sum;
  }
}`,
  },
]

export const PYTHON_EXAMPLES = [
  {
    id: 'python-factorial', title: 'Recursion: factorial(4)',
    code: `def factorial(n):
    if n <= 1:
        return 1
    return n * factorial(n - 1)

print(factorial(4))`,
  },
  {
    id: 'python-bubble', title: 'Bubble sort (5 elements)',
    code: `arr = [5, 2, 4, 1, 3]
for i in range(len(arr) - 1):
    for j in range(len(arr) - i - 1):
        if arr[j] > arr[j + 1]:
            temp = arr[j]
            arr[j] = arr[j + 1]
            arr[j + 1] = temp

print(arr)`,
  },
  {
    id: 'python-binary', title: 'Binary search',
    code: `def binary_search(arr, target):
    lo, hi = 0, len(arr) - 1
    while lo <= hi:
        mid = (lo + hi) // 2
        if arr[mid] == target:
            return mid
        elif arr[mid] < target:
            lo = mid + 1
        else:
            hi = mid - 1
    return -1

print(binary_search([1, 3, 5, 7, 9, 11, 13], 11))`,
  },
]

export const CPP_EXAMPLES = [
  {
    id: 'cpp-factorial', title: 'Recursion: factorial(4)',
    code: `#include <iostream>

int factorial(int n) {
  if (n <= 1) return 1;
  return n * factorial(n - 1);
}

int main() {
  std::cout << factorial(4) << '\\n';
  return 0;
}`,
  },
  {
    id: 'cpp-bubble', title: 'Bubble sort (5 elements)',
    code: `#include <iostream>
#include <vector>

int main() {
  std::vector<int> arr = {5, 2, 4, 1, 3};
  const int n = arr.size();
  for (int i = 0; i < n - 1; i++) {
    for (int j = 0; j < n - i - 1; j++) {
      if (arr[j] > arr[j + 1]) {
        int temp = arr[j];
        arr[j] = arr[j + 1];
        arr[j + 1] = temp;
      }
    }
  }
  for (int i = 0; i < n; i++) {
    if (i > 0) std::cout << " ";
    std::cout << arr[i];
  }
  std::cout << std::endl;
}`,
  },
  {
    id: 'cpp-binary', title: 'Binary search',
    code: `#include <iostream>
#include <vector>

int binarySearch(const std::vector<int>& arr, int target) {
  int lo = 0;
  int hi = arr.size() - 1;
  while (lo <= hi) {
    int mid = (lo + hi) / 2;
    if (arr[mid] == target) return mid;
    if (arr[mid] < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

int main() {
  std::vector<int> sorted = {1, 3, 5, 7, 9, 11, 13};
  std::cout << binarySearch(sorted, 11) << '\\n';
}`,
  },
]
